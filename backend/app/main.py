"""
main.py

The FastAPI app with the agent streaming endpoint, auth routes, and sketch routes.

    POST /api/run   body: { prompt, model, mode }   -> text/event-stream of StageEvents
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from .agent.loop import AgentLoop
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


@app.get("/api/health")
def health() -> dict:
    return {"ok": True}


@app.post("/api/run")
async def run(
    req: RunRequest,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> StreamingResponse:
    def make_loop():
        loop = AgentLoop(
            prompt=req.prompt,
            model=resolve_model(req.model),
            mode=req.mode,
            code_generator=CodeGenerator(model=resolve_model(req.model)),
            renderer=Renderer(),
            evaluator=Evaluator(),
            max_loops=MAX_LOOPS,
            error_threshold=ERROR_THRESHOLD,
            image_searcher=ImageSearcher() if req.mode == "image_grounded" else None,
        )
        return loop.run()

    # If user is authenticated, wrap the stream to save the sketch on DONE
    user_id = user["user_id"] if user else None

    return StreamingResponse(
        stream_events(make_loop, user_id=user_id, prompt=req.prompt, model=req.model, mode=req.mode),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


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
