"""
main.py

The FastAPI app with the agent streaming endpoint, auth routes, and sketch routes.

    POST /api/run   body: { prompt, model, mode }   -> text/event-stream of StageEvents
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from .agent.loop import AgentLoop
from .agent.session import create_session, get_session
from .auth import get_optional_user
from .config import ERROR_THRESHOLD, MAX_LOOPS, resolve_model
from .providers.code_generator import CodeGenerator
from .providers.evaluator import Evaluator
from .providers.image_search import ImageSearcher
from .providers.renderer import Renderer
from .routes.auth_routes import router as auth_router
from .routes.sketch_routes import router as sketch_router
from .schemas import RenderRequest, RunRequest
from .sse import stream_events

logger = logging.getLogger(__name__)

app = FastAPI(title="P5Agent Backend")

# The Vite dev server runs on 5173; allow it to call us during development.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register route modules
app.include_router(auth_router)
app.include_router(sketch_router)


class MessageRequest(BaseModel):
    message: str


@app.get("/api/health")
def health() -> dict:
    return {"ok": True}


@app.post("/api/run")
async def run(
    req: RunRequest,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> StreamingResponse:
    session = create_session()
    run_id = session.run_id

    def make_loop():
        provided_target = req.target_image_data_url if (
            req.target_image_data_url and req.mode == "image_grounded"
        ) else None
        loop = AgentLoop(
            prompt=req.prompt,
            model=resolve_model(req.model),
            mode=req.mode,
            code_generator=CodeGenerator(model=resolve_model(req.model)),
            renderer=Renderer(),
            evaluator=Evaluator(),
            max_loops=MAX_LOOPS,
            error_threshold=ERROR_THRESHOLD,
            image_searcher=ImageSearcher() if req.mode == "image_grounded" and not provided_target else None,
            provided_target_image=provided_target,
        )
        return loop.run(
            message_queue=session.message_queue,
            pause_event=session.pause_event,
        )

    # If user is authenticated, wrap the stream to save the sketch on DONE
    user_id = user["user_id"] if user else None

    return StreamingResponse(
        stream_events(make_loop, user_id=user_id, prompt=req.prompt, model=req.model, mode=req.mode, run_id=run_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Run-Id": run_id,
        },
    )


@app.post("/api/run/{run_id}/message")
async def post_message(run_id: str, req: MessageRequest) -> dict:
    """Enqueue a user revision message for an active run."""
    session = get_session(run_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Run not found")
    session.message_queue.put(req.message)
    return {"ok": True, "queued": True}


@app.post("/api/run/{run_id}/pause")
async def pause_run(run_id: str) -> dict:
    """Pause an active run after the current iteration completes."""
    session = get_session(run_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Run not found")
    session.pause_event.clear()
    return {"ok": True}


@app.post("/api/run/{run_id}/resume")
async def resume_run(run_id: str) -> dict:
    """Resume a paused run."""
    session = get_session(run_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Run not found")
    session.pause_event.set()
    return {"ok": True}


@app.post("/api/render")
async def render_code(req: RenderRequest) -> dict:
    """Render user-edited p5.js code and return the image. No LLM calls."""
    def _render():
        renderer = Renderer()
        return renderer.render(req.code)

    result = await asyncio.get_event_loop().run_in_executor(None, _render)
    return {
        "image": result.image_data_url,
        "errors": result.errors,
        "ok": result.ok,
        "is_animated": result.is_animated,
    }
