"""
sse.py  (PROVIDED)

Bridges a SYNCHRONOUS agent loop (a generator that yields StageEvents, just like
your CLI lab loop) to an ASYNC Server-Sent Events response.

Why the thread + queue dance? Your agent loop is blocking (it calls the Claude
API and drives Playwright, which uses its sync API). Running blocking code
directly inside FastAPI's async event loop would stall the server and break
Playwright. So we run the loop in a worker thread and forward each event to the
async side through a thread-safe queue.

You don't need to touch this — just make AgentLoop.run() a generator that yields
StageEvent objects.
"""

from __future__ import annotations

import asyncio
import queue
import threading
from typing import AsyncIterator, Callable, Iterator

from .schemas import StageEvent

_SENTINEL = object()


def encode_sse(event: StageEvent) -> str:
    """Format one StageEvent as an SSE 'data:' frame (JSON payload)."""
    return f"data: {event.model_dump_json()}\n\n"


async def stream_events(make_loop: Callable[[], Iterator[StageEvent]]) -> AsyncIterator[str]:
    """
    Run the sync generator returned by `make_loop()` in a worker thread and yield
    SSE-encoded frames as events arrive. Also emits a final comment frame so the
    client knows the stream closed cleanly.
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
            q.put(_SENTINEL)

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()

    loop = asyncio.get_event_loop()
    while True:
        item = await loop.run_in_executor(None, q.get)
        if item is _SENTINEL:
            break
        assert isinstance(item, StageEvent)
        yield encode_sse(item)

    yield ": stream-complete\n\n"
