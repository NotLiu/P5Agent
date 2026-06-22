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

The worker thread holds a global concurrency permit (see app/concurrency.py) for
the whole run, so overlapping runs queue instead of all rendering at once. Each
subscriber is an asyncio.Queue fed from the worker thread via the loop, so a live
stream waits for events without tying up a threadpool thread on a blocking
`queue.get` — that keeps the executor free for the bounded renders.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import collections
import io
import logging
import os
import re
import threading
from typing import AsyncIterator, Callable, Iterator

from .agent.session import remove_session
from .concurrency import run_slot
from .schemas import StageEvent, StagePayload

logger = logging.getLogger(__name__)

_SENTINEL = object()

# Persisted render/target images are downscaled to this max edge (preserving
# aspect ratio) and re-encoded as WebP before saving, so the DB stores small
# thumbnails instead of full-res base64 PNGs.
THUMBNAIL_MAX_EDGE = 256
THUMBNAIL_QUALITY = 80

_DATA_URL_RE = re.compile(r"^data:(?P<mime>[^;,]+)?(?:;base64)?,(?P<data>.*)$", re.DOTALL)


def _thumbnail_data_url(data_url: str | None) -> str | None:
    """Downscale a base64 image data URL to a small WebP thumbnail.

    Decodes the data URL, resizes preserving aspect ratio so the longest edge is
    at most ``THUMBNAIL_MAX_EDGE`` px, and re-encodes as WebP. Returns the value
    unchanged if it isn't a decodable image data URL, so persistence never
    crashes on an unexpected payload.
    """
    if not data_url:
        return data_url
    match = _DATA_URL_RE.match(data_url)
    if not match:
        return data_url
    try:
        raw = base64.b64decode(match.group("data"), validate=True)
    except (binascii.Error, ValueError):
        return data_url
    try:
        from PIL import Image

        with Image.open(io.BytesIO(raw)) as img:
            img = img.convert("RGB")
            img.thumbnail((THUMBNAIL_MAX_EDGE, THUMBNAIL_MAX_EDGE))
            out = io.BytesIO()
            img.save(out, format="WEBP", quality=THUMBNAIL_QUALITY)
        encoded = base64.b64encode(out.getvalue()).decode("ascii")
        return f"data:image/webp;base64,{encoded}"
    except Exception:
        logger.exception("Failed to thumbnail image; storing original payload")
        return data_url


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
        # The event loop the consumers run on. Captured here because the worker
        # thread publishes events and must hand them to each (loop-bound)
        # asyncio.Queue via call_soon_threadsafe. Every hub is created inside the
        # running server loop (see stream_events), so this is always available.
        self._loop = asyncio.get_running_loop()
        self._lock = threading.Lock()
        self._seq = 0
        self._buffer: "collections.deque[tuple[int, StageEvent]]" = collections.deque(
            maxlen=buffer_size
        )
        self._subscribers: list["asyncio.Queue[object]"] = []
        self._closed = False

    def _deliver(self, sub: "asyncio.Queue[object]", item: object) -> None:
        """Hand one item to a loop-bound subscriber queue from any thread."""
        try:
            self._loop.call_soon_threadsafe(sub.put_nowait, item)
        except RuntimeError:
            # Loop is closed (server shutting down); nothing left to deliver to.
            pass

    def publish(self, event: StageEvent) -> int:
        with self._lock:
            self._seq += 1
            seq = self._seq
            self._buffer.append((seq, event))
            for sub in self._subscribers:
                self._deliver(sub, (seq, event))
        return seq

    def close(self) -> None:
        with self._lock:
            self._closed = True
            for sub in self._subscribers:
                self._deliver(sub, _SENTINEL)

    def subscribe(self, last_event_id: int = 0) -> "asyncio.Queue[object]":
        """Return a queue that replays buffered events with id > last_event_id,
        then receives live events. If the run already finished, the queue gets
        the replayable tail followed immediately by the sentinel.

        Must be called from the event loop thread (it is, from `_consume`), so
        the synchronous replay puts land on the right loop."""
        sub: "asyncio.Queue[object]" = asyncio.Queue()
        with self._lock:
            for seq, ev in self._buffer:
                if seq > last_event_id:
                    sub.put_nowait((seq, ev))
            if self._closed:
                sub.put_nowait(_SENTINEL)
            else:
                self._subscribers.append(sub)
        return sub

    def unsubscribe(self, sub: "asyncio.Queue[object]") -> None:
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
    silence. Shared by the initial run stream and the re-attach endpoint.

    Waits on an asyncio.Queue (fed by the worker thread via the loop) instead of
    a blocking `queue.get` in the threadpool, so an idle-but-alive stream never
    holds an executor thread hostage."""
    sub = hub.subscribe(last_event_id)
    try:
        while True:
            try:
                item = await asyncio.wait_for(sub.get(), timeout=HEARTBEAT_SECONDS)
            except asyncio.TimeoutError:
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
        "snapshot": None,
        "first_event": True,
    }

    def track(item: StageEvent) -> None:
        """Fold one event into the persistence accumulators."""
        if acc["first_event"] and run_id:
            item.runId = run_id
            acc["first_event"] = False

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
        if not (user_id and acc["final_status"] and prompt):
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
            target_image_url=_thumbnail_data_url(acc["target_image"]),
            render_image_url=_thumbnail_data_url(acc["render_image"]),
            iterations=acc["iterations"] or None,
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
            was_queued = False

            def on_queued(position: int, total: int) -> None:
                nonlocal was_queued
                was_queued = True
                hub.publish(StageEvent(
                    stage="QUEUED",
                    iteration=0,
                    tokens=0,
                    payload=StagePayload(
                        message=f"In queue: position {position} of {total}",
                        queue_position=position,
                        queue_total=total,
                    ),
                ))

            # Hold a global concurrency permit for the whole run: overlapping
            # runs beyond the cap queue here (the consumer just sees heartbeats
            # until a slot frees) so concurrent renders can't exhaust memory.
            with run_slot(
                f"run {run_id or 'anonymous'}",
                run_id=run_id or "",
                on_queued=on_queued,
            ):
                if was_queued:
                    hub.publish(StageEvent(
                        stage="QUEUE_CLEARED",
                        iteration=0,
                        tokens=0,
                        payload=StagePayload(message="Your run is starting!"),
                    ))
                try:
                    for event in make_loop():
                        track(event)
                        hub.publish(event)
                finally:
                    # Release this worker thread's persistent Chromium before
                    # the slot is freed, so browser memory drops before the next
                    # queued run launches its own.
                    from .providers.renderer import Renderer

                    Renderer.shutdown_thread()
        except Exception as exc:  # noqa: BLE001 - surface loop errors to the client
            logger.exception("Worker error in run %s", run_id)
            acc["final_status"] = "error"
            # final_code may be None if error was before code gen — that's OK
            err = StageEvent(
                stage="DONE",
                iteration=0,
                tokens=acc["final_tokens"],
                status="error",
                payload={"message": f"Backend error: {type(exc).__name__}: {exc}"},
            )
            track(err)
            hub.publish(err)
        finally:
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
