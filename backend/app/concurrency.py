"""
concurrency.py

Global concurrency cap for the heavy, memory-hungry operations on the box: agent
runs and standalone headless-Chromium renders. Each such operation holds one
permit for its full duration, so at most ``MAX_CONCURRENT_RUNS`` execute at once;
additional work blocks (queues) until a permit frees.

This bounds the number of live Chromium browsers + in-flight agent loops so a
burst of overlapping runs can't exhaust memory on the 8 GB Railway instance
(especially with a resident CLIP model) or pile up blocking work. The permit is
acquired inside the worker thread (agent run) or the render executor thread
(``/api/render``), never on the event loop, so the async server stays responsive
while extra runs wait their turn.

Queue tracking
--------------
When the semaphore is full, newly arriving runs are registered in an ordered
queue so their position can be reported to clients via SSE events and a polling
endpoint. The ``on_queued`` callback lets the caller (``sse.py``) emit a QUEUED
event before the thread blocks, and the queue is cleaned up when the slot is
acquired.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from collections import OrderedDict
from contextlib import contextmanager
from typing import Callable, Iterator

logger = logging.getLogger(__name__)

# Max concurrent agent runs / headless renders. Default kept small (memory, not
# CPU, is the constraint) and overridable via env for bigger instances.
MAX_CONCURRENT_RUNS = max(1, int(os.getenv("MAX_CONCURRENT_RUNS", "1")))

_run_semaphore = threading.BoundedSemaphore(MAX_CONCURRENT_RUNS)

# ---------------------------------------------------------------------------
# Queue tracking
# ---------------------------------------------------------------------------
_queue_lock = threading.Lock()
_queue: OrderedDict[str, threading.Event] = OrderedDict()
_active_count = 0


def get_queue_position(run_id: str) -> tuple[int, int]:
    """Return ``(position, total)`` for a queued run. ``position=0`` means running."""
    with _queue_lock:
        keys = list(_queue.keys())
        if run_id in keys:
            return keys.index(run_id) + 1, len(keys)
        return 0, len(keys)


def get_queue_info() -> dict:
    """Return a snapshot of the current queue state."""
    with _queue_lock:
        return {"active": _active_count, "max": MAX_CONCURRENT_RUNS, "queued": len(_queue)}


@contextmanager
def run_slot(
    label: str,
    run_id: str = "",
    on_queued: Callable[[int, int], None] | None = None,
) -> Iterator[None]:
    """Hold one global concurrency permit for the duration of the ``with`` block.

    Blocks (queues) until a permit is free. Call from a worker/executor thread,
    not the event loop, since acquiring may block.

    Parameters
    ----------
    label:
        Human-readable description for log messages.
    run_id:
        Unique identifier for this run, used for queue-position tracking.
    on_queued:
        Optional callback ``(position, total)`` invoked once when the run is
        queued behind other work. The caller can use this to emit a QUEUED SSE
        event before the thread blocks on the semaphore.
    """
    global _active_count
    start = time.monotonic()

    if not _run_semaphore.acquire(blocking=False):
        # Register in the queue so position is visible to callers / API.
        with _queue_lock:
            _queue[run_id] = threading.Event()

        pos, total = get_queue_position(run_id)
        if on_queued:
            on_queued(pos, total)

        logger.info(
            "Concurrency cap reached (limit=%d); %s is queued at position %d",
            MAX_CONCURRENT_RUNS, label, pos,
        )

        # Block until a slot is available.
        _run_semaphore.acquire()

        # Remove from queue now that we have a slot.
        with _queue_lock:
            _queue.pop(run_id, None)

        logger.info("%s acquired a slot after waiting %.2fs",
                    label, time.monotonic() - start)

    with _queue_lock:
        _active_count += 1
    try:
        yield
    finally:
        with _queue_lock:
            _active_count -= 1
        _run_semaphore.release()
