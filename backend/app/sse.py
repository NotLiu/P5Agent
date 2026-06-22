"""
sse.py

Bridges a SYNCHRONOUS agent loop (a generator that yields StageEvents) to an
ASYNC Server-Sent Events response.

The agent loop is blocking (Claude API + Playwright sync API). Running blocking
code inside FastAPI's async event loop would stall everything, so we run the loop
in a worker thread and forward each event via a thread-safe queue.

Persistence and cleanup are owned by the WORKER thread, not the SSE consumer, so
that a (possibly partial) sketch is still saved even when the client disconnects
mid-run — e.g. when the frontend aborts the stream right after requesting a stop.

Two resilience features layer on top of that worker-thread model without changing
the StageEvent contract or the persistence path:

  * Heartbeats — the consumer emits an SSE comment frame every HEARTBEAT_SECONDS
    of silence so the client can tell a slow-but-alive stream from a dead one.
  * Re-attach / resume — each emitted event is fanned out through a per-run
    `RunHub` that also keeps a bounded replay buffer keyed by a monotonic event
    id. A client that drops mid-run can re-attach (see the GET stream endpoint)
    with a `Last-Event-ID`, replay the events it missed, and keep streaming live.
    The hub is decoupled from any single request, so the worker keeps producing
    (and persisting) regardless of how many consumers come and go.
"""

from __future__ import annotations

import asyncio
import collections
import logging
import os
import queue
import threading
from typing import AsyncIterator, Callable, Iterator

from .agent.session import remove_session
from .schemas import StageEvent

logger = logging.getLogger(__name__)

_SENTINEL = object()

# How long the consumer waits for an event before emitting a keep-alive comment
# frame. Must be comfortably shorter than the client's idle timeout so a healthy
# but quiet stream (e.g. mid LLM call) keeps the client's timer fed.
HEARTBEAT_SECONDS = float(os.getenv("SSE_HEARTBEAT_SECONDS", "15"))

# Number of most-recent events retained per run for replay on re-attach. Bounded
# because events can carry base64 image payloads; this only needs to cover the
# handful of events missed during a transient drop, not the whole run.
RUN_HUB_BUFFER = int(os.getenv("SSE_RUN_HUB_BUFFER", "64"))

# How long a finished run's hub lingers in the registry so a client that drops
# right at the end can still re-attach and drain the final (DONE) event.
RUN_HUB_TTL_SECONDS = float(os.getenv("SSE_RUN_HUB_TTL_SECONDS", "60"))


class RunHub:
    """Fan-out + bounded replay buffer for one run's StageEvents.

    The worker thread calls `publish` for every event; each call assigns a
    monotonic event id, appends to the replay buffer, and pushes to every live
    subscriber. Consumers `subscribe` (optionally replaying events after a given
    id) and read `(event_id, event)` tuples until they receive `_SENTINEL`.
    """

    def __init__(self, run_id: str, buffer_size: int = RUN_HUB_BUFFER) -> None:
        self.run_id = run_id
        self._lock = threading.Lock()
        self._seq = 0
        self._buffer: "collections.deque[tuple[int, StageEvent]]" = collections.deque(
            maxlen=buffer_size
        )
        self._subscribers: list["queue.Queue[object]"] = []
        self._closed = False

    def publish(self, event: StageEvent) -> int:
        with self._lock:
            self._seq += 1
            seq = self._seq
            self._buffer.append((seq, event))
            for sub in self._subscribers:
                sub.put((seq, event))
        return seq

    def close(self) -> None:
        with self._lock:
            self._closed = True
            for sub in self._subscribers:
                sub.put(_SENTINEL)

    def subscribe(self, last_event_id: int = 0) -> "queue.Queue[object]":
        """Return a queue that replays buffered events with id > last_event_id,
        then receives live events. If the run already finished, the queue gets
        the replayable tail followed immediately by the sentinel."""
        sub: "queue.Queue[object]" = queue.Queue()
        with self._lock:
            for seq, ev in self._buffer:
                if seq > last_event_id:
                    sub.put((seq, ev))
            if self._closed:
                sub.put(_SENTINEL)
            else:
                self._subscribers.append(sub)
        return sub

    def unsubscribe(self, sub: "queue.Queue[object]") -> None:
        with self._lock:
            try:
                self._subscribers.remove(sub)
            except ValueError:
                pass


# Module-level run-hub registry: run_id -> RunHub
_hubs: dict[str, RunHub] = {}
_hubs_lock = threading.Lock()


def create_hub(run_id: str) -> RunHub:
    hub = RunHub(run_id)
    with _hubs_lock:
        _hubs[run_id] = hub
    return hub


def get_hub(run_id: str) -> RunHub | None:
    with _hubs_lock:
        return _hubs.get(run_id)


def _remove_hub(run_id: str) -> None:
    with _hubs_lock:
        _hubs.pop(run_id, None)


def encode_sse(event: StageEvent, event_id: int | None = None) -> str:
    """Format one StageEvent as an SSE frame. Includes an `id:` line when an
    event id is supplied so clients can track Last-Event-ID for resume."""
    prefix = f"id: {event_id}\n" if event_id is not None else ""
    return f"{prefix}data: {event.model_dump_json()}\n\n"


async def _consume(hub: RunHub, last_event_id: int = 0) -> AsyncIterator[str]:
    """Stream a hub's events as SSE frames, emitting heartbeat comments during
    silence. Shared by the initial run stream and the re-attach endpoint."""
    loop = asyncio.get_running_loop()
    sub = hub.subscribe(last_event_id)
    try:
        while True:
            try:
                item = await loop.run_in_executor(
                    None, lambda: sub.get(timeout=HEARTBEAT_SECONDS)
                )
            except queue.Empty:
                # No event for a while: keep the connection (and the client's
                # idle timer) alive with a comment frame.
                yield ": heartbeat\n\n"
                continue
            if item is _SENTINEL:
                break
            seq, event = item  # type: ignore[misc]
            assert isinstance(event, StageEvent)
            yield encode_sse(event, seq)
    finally:
        hub.unsubscribe(sub)

    yield ": stream-complete\n\n"


async def resume_stream(run_id: str, last_event_id: int = 0) -> AsyncIterator[str] | None:
    """Re-attach to a still-live (or recently finished) run. Returns None if no
    hub exists for the run id (unknown or expired)."""
    hub = get_hub(run_id)
    if hub is None:
        return None
    return _consume(hub, last_event_id)


async def stream_events(
    make_loop: Callable[[], Iterator[StageEvent]],
    user_id: str | None = None,
    prompt: str | None = None,
    model: str | None = None,
    mode: str | None = None,
    run_id: str | None = None,
) -> AsyncIterator[str]:
    """
    Run the sync generator returned by `make_loop()` in a worker thread and yield
    SSE-encoded frames as events arrive. The worker persists the sketch (on any
    terminal status, including `stopped`) and cleans up regardless of whether the
    client is still connected.
    """
    loop = asyncio.get_running_loop()
    hub = create_hub(run_id) if run_id else RunHub("anonymous")

    # Persistence accumulators, owned and mutated only by the worker thread.
    acc: dict = {
        "final_code": None,
        "final_tokens": 0,
        "final_error": 1.0,
        "final_status": None,
        "target_image": None,
        "render_image": None,
        "iterations": [],
        "event_log": [],
        "snapshot": None,
        "first_event": True,
    }

    def track(item: StageEvent) -> None:
        """Fold one event into the persistence accumulators."""
        if acc["first_event"] and run_id:
            item.runId = run_id
            acc["first_event"] = False

        acc["event_log"].append(item.model_dump())
        acc["final_tokens"] = item.tokens
        if item.payload:
            if item.payload.code:
                acc["final_code"] = item.payload.code
            if item.payload.targetImage:
                acc["target_image"] = item.payload.targetImage
            if item.payload.render:
                acc["render_image"] = item.payload.render
        if item.stage == "DONE":
            acc["final_status"] = item.status
            if item.error is not None:
                acc["final_error"] = item.error
            # The loop's terminal event carries the BEST-so-far code/render (the
            # lowest-error iteration), which may differ from the last iteration's.
            # Override the accumulators so the persisted sketch is the best one,
            # for both `max_loops` and `stopped`.
            if item.payload:
                if item.payload.code:
                    acc["final_code"] = item.payload.code
                if item.payload.render:
                    acc["render_image"] = item.payload.render

        if item.stage == "GENERATE_CODE" and item.payload and item.payload.code:
            acc["snapshot"] = {
                "iteration": item.iteration,
                "code": item.payload.code,
                "error": None,
                "feedback": None,
            }
            acc["iterations"].append(acc["snapshot"])
        elif item.stage == "COMPARE":
            if acc["snapshot"] is not None:
                if item.error is not None:
                    acc["snapshot"]["error"] = item.error
                if item.payload and item.payload.message:
                    acc["snapshot"]["feedback"] = item.payload.message
        elif item.stage == "REVISE" and item.payload and item.payload.code:
            acc["snapshot"] = {
                "iteration": item.iteration,
                "code": item.payload.code,
                "error": None,
                "feedback": None,
            }
            acc["iterations"].append(acc["snapshot"])

    def persist() -> None:
        """Save the (possibly partial) sketch to Postgres from the worker thread."""
        if not (user_id and acc["final_status"] and acc["final_code"] and prompt):
            return
        from .db import save_sketch

        coro = save_sketch(
            user_id=user_id,
            prompt=prompt,
            mode=mode or "prompt_only",
            model=model or "minimax-m3",
            token_usage=acc["final_tokens"],
            status=acc["final_status"],
            error=acc["final_error"],
            p5_code=acc["final_code"],
            target_image_url=acc["target_image"],
            render_image_url=acc["render_image"],
            iterations=acc["iterations"] or None,
            event_log=acc["event_log"] or None,
        )
        # save_sketch is a coroutine bound to the server's event loop; schedule it
        # there from this worker thread and block until it completes.
        try:
            fut = asyncio.run_coroutine_threadsafe(coro, loop)
            fut.result(timeout=60)
            logger.info("Sketch saved for user=%s prompt=%s status=%s",
                        user_id, prompt[:50], acc["final_status"])
        except Exception:
            logger.exception("Failed to save sketch to Postgres")

    def worker() -> None:
        try:
            for event in make_loop():
                track(event)
                hub.publish(event)
        except Exception as exc:  # noqa: BLE001 - surface loop errors to the client
            err = StageEvent(
                stage="DONE",
                iteration=0,
                tokens=acc["final_tokens"],
                status="max_loops",
                payload={"message": f"Backend error: {type(exc).__name__}: {exc}"},
            )
            track(err)
            hub.publish(err)
        finally:
            # Release this worker thread's persistent Chromium before it exits.
            from .providers.renderer import Renderer

            Renderer.shutdown_thread()
            # Persist and clean up independently of the client connection.
            persist()
            if run_id:
                remove_session(run_id)
            # Signal end-of-stream to current/future consumers, then expire the
            # hub after a grace period so a late re-attach can still drain DONE.
            hub.close()
            if run_id:
                threading.Timer(RUN_HUB_TTL_SECONDS, _remove_hub, args=(run_id,)).start()

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()

    async for frame in _consume(hub, last_event_id=0):
        yield frame
