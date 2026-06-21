"""
sse.py

Bridges a SYNCHRONOUS agent loop (a generator that yields StageEvents) to an
ASYNC Server-Sent Events response.

The agent loop is blocking (Claude API + Playwright sync API). Running blocking
code inside FastAPI's async event loop would stall everything, so we run the loop
in a worker thread and forward each event via a thread-safe queue.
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
    SSE-encoded frames as events arrive. If a user_id is provided, saves the
    completed sketch to Postgres on the DONE event.
    """
    q: "queue.Queue[object]" = queue.Queue()

    def worker() -> None:
        try:
            for event in make_loop():
                q.put(event)
        except Exception as exc:  # noqa: BLE001 - surface loop errors to the client
            err = StageEvent(
                stage="DONE",
                iteration=0,
                tokens=0,
                status="max_loops",
                payload={"message": f"Backend error: {type(exc).__name__}: {exc}"},
            )
            q.put(err)
        finally:
            # Release this worker thread's persistent Chromium before it exits.
            from .providers.renderer import Renderer

            Renderer.shutdown_thread()
            q.put(_SENTINEL)

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()

    # Track data for sketch saving
    final_code: str | None = None
    final_tokens = 0
    final_error = 1.0
    final_status: str | None = None
    target_image: str | None = None
    render_image: str | None = None

    # Per-iteration tracking
    iterations: list[dict] = []
    event_log: list[dict] = []
    current_iteration_snapshot: dict | None = None

    first_event = True
    loop = asyncio.get_event_loop()
    while True:
        item = await loop.run_in_executor(None, q.get)
        if item is _SENTINEL:
            break
        assert isinstance(item, StageEvent)

        # Inject runId into the first SSE event
        if first_event and run_id:
            item.runId = run_id
            first_event = False

        # Append raw event to event_log
        event_log.append(item.model_dump())

        # Track artifacts for sketch persistence
        final_tokens = item.tokens
        if item.payload:
            if item.payload.code:
                final_code = item.payload.code
            if item.payload.targetImage:
                target_image = item.payload.targetImage
            if item.payload.render:
                render_image = item.payload.render
        if item.stage == "DONE":
            final_status = item.status
            if item.error is not None:
                final_error = item.error

        # Build per-iteration snapshots (code + error + feedback only, no images)
        if item.stage == "GENERATE_CODE" and item.payload and item.payload.code:
            current_iteration_snapshot = {
                "iteration": item.iteration,
                "code": item.payload.code,
                "error": None,
                "feedback": None,
            }
            iterations.append(current_iteration_snapshot)
        elif item.stage == "COMPARE":
            if current_iteration_snapshot is not None:
                if item.error is not None:
                    current_iteration_snapshot["error"] = item.error
                if item.payload and item.payload.message:
                    current_iteration_snapshot["feedback"] = item.payload.message
        elif item.stage == "REVISE" and item.payload and item.payload.code:
            current_iteration_snapshot = {
                "iteration": item.iteration,
                "code": item.payload.code,
                "error": None,
                "feedback": None,
            }
            iterations.append(current_iteration_snapshot)

        yield encode_sse(item)

    # Save sketch to Postgres if user is authenticated and run completed
    if user_id and final_status and final_code and prompt:
        try:
            from .db import save_sketch

            await save_sketch(
                user_id=user_id,
                prompt=prompt,
                mode=mode or "prompt_only",
                model=model or "claude-haiku",
                token_usage=final_tokens,
                status=final_status,
                error=final_error,
                p5_code=final_code,
                target_image_url=target_image,
                render_image_url=render_image,
                iterations=iterations if iterations else None,
                event_log=event_log if event_log else None,
            )
            logger.info("Sketch saved for user=%s prompt=%s", user_id, prompt[:50])
        except Exception:
            logger.exception("Failed to save sketch to Postgres")

    # Clean up session from registry
    if run_id:
        remove_session(run_id)

    yield ": stream-complete\n\n"
