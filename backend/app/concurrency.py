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
"""

from __future__ import annotations

import logging
import os
import threading
import time
from contextlib import contextmanager
from typing import Iterator

logger = logging.getLogger(__name__)

# Max concurrent agent runs / headless renders. Default kept small (memory, not
# CPU, is the constraint) and overridable via env for bigger instances.
MAX_CONCURRENT_RUNS = max(1, int(os.getenv("MAX_CONCURRENT_RUNS", "3")))

_run_semaphore = threading.BoundedSemaphore(MAX_CONCURRENT_RUNS)


@contextmanager
def run_slot(label: str) -> Iterator[None]:
    """Hold one global concurrency permit for the duration of the ``with`` block.

    Blocks (queues) until a permit is free. Call from a worker/executor thread,
    not the event loop, since acquiring may block.
    """
    start = time.monotonic()
    if not _run_semaphore.acquire(blocking=False):
        logger.info(
            "Concurrency cap reached (limit=%d); %s is queued",
            MAX_CONCURRENT_RUNS, label,
        )
        _run_semaphore.acquire()
        logger.info("%s acquired a slot after waiting %.2fs",
                    label, time.monotonic() - start)
    try:
        yield
    finally:
        _run_semaphore.release()
