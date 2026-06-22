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
"""

from __future__ import annotations

import asyncio
import logging
import queue
import threading
from typing import AsyncIterator, Callable, Iterator

from .agent.session import remove_session
from .schemas import StageEvent

logger = logging.getLogger(__name__)

_SENTINEL = object()


def encode_sse(event: StageEvent) -> str:
    """Format one StageEvent as an SSE 'data:' frame (JSON payload)."""
    return f"data: {event.model_dump_json()}\n\n"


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
    q: "queue.Queue[object]" = queue.Queue()
    loop = asyncio.get_running_loop()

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
                q.put(event)
        except Exception as exc:  # noqa: BLE001 - surface loop errors to the client
            err = StageEvent(
                stage="DONE",
                iteration=0,
                tokens=acc["final_tokens"],
                status="max_loops",
                payload={"message": f"Backend error: {type(exc).__name__}: {exc}"},
            )
            track(err)
            q.put(err)
        finally:
            # Release this worker thread's persistent Chromium before it exits.
            from .providers.renderer import Renderer

            Renderer.shutdown_thread()
            # Persist and clean up independently of the client connection.
            persist()
            if run_id:
                remove_session(run_id)
            q.put(_SENTINEL)

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()

    while True:
        item = await loop.run_in_executor(None, q.get)
        if item is _SENTINEL:
            break
        assert isinstance(item, StageEvent)
        yield encode_sse(item)

    yield ": stream-complete\n\n"
