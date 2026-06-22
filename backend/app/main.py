"""
main.py

The FastAPI app with the agent streaming endpoint, auth routes, and sketch routes.

    POST /api/run   body: { prompt, model, mode }   -> text/event-stream of StageEvents
"""

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .agent.loop import AgentLoop
from .agent.session import create_session, get_session
from .auth import get_current_user, get_optional_user
from .concurrency import get_queue_info, get_queue_position, run_slot
from .config import ERROR_THRESHOLD, MAX_LOOPS, resolve_model
from .providers.code_generator import CodeGenerator
from .providers.evaluator import Evaluator
from .providers.image_search import ImageSearcher
from .providers.renderer import Renderer
from .ratelimit import SlidingWindowRateLimiter
from .routes.auth_routes import router as auth_router
from .routes.sketch_routes import router as sketch_router
from .schemas import RenderRequest, RunRequest
from .sse import resume_stream, stream_events

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """App lifespan: nothing to set up on startup; on shutdown dispose the shared
    Postgres engine so connections are closed cleanly. (Replaces the deprecated
    @app.on_event startup/shutdown handlers.)"""
    yield
    from .db import dispose_engine

    await dispose_engine()


app = FastAPI(title="P5Agent Backend", lifespan=lifespan)

# Render endpoint guards: cap how much code we accept and how often a caller may
# hit the headless renderer. Defaults are generous for real sketches but block
# abuse; both are overridable via env vars.
MAX_RENDER_CODE_BYTES = int(os.getenv("MAX_RENDER_CODE_BYTES", str(256 * 1024)))
RENDER_RATE_LIMIT = int(os.getenv("RENDER_RATE_LIMIT", "30"))
RENDER_RATE_WINDOW_SECONDS = float(os.getenv("RENDER_RATE_WINDOW_SECONDS", "60"))
_render_limiter = SlidingWindowRateLimiter(RENDER_RATE_LIMIT, RENDER_RATE_WINDOW_SECONDS)

# In production the frontend is served same-origin from this app, so CORS is a
# no-op; in development the Vite dev server (5173) calls us cross-origin. Allow
# overriding the permitted origins via the CORS_ORIGINS env var (comma list).
_cors_origins = [
    o.strip()
    for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
    # Expose the run id so the SSE client can read it cross-origin and re-attach.
    expose_headers=["X-Run-Id"],
)

# Register route modules
app.include_router(auth_router)
app.include_router(sketch_router)


class MessageRequest(BaseModel):
    message: str


@app.get("/api/health")
def health() -> dict:
    return {"ok": True}


@app.get("/api/queue")
async def queue_status() -> dict:
    """Return current queue state: active slots, max capacity, queued count."""
    return get_queue_info()


@app.get("/api/run/{run_id}/queue-position")
async def run_queue_position(run_id: str) -> dict:
    """Return the queue position for a specific run."""
    pos, total = get_queue_position(run_id)
    return {"position": pos, "total": total, "is_queued": pos > 0}


@app.post("/api/run")
async def run(
    req: RunRequest,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> StreamingResponse:
    # Bound a continuation's seed code the same way the render endpoint bounds
    # submitted code, so a continuation can't smuggle in an oversized payload.
    if req.seed_code is not None and len(req.seed_code.encode("utf-8")) > MAX_RENDER_CODE_BYTES:
        raise HTTPException(status_code=413, detail="Seed code too large")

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
            code_generator=CodeGenerator(model=resolve_model(req.model), tier=req.model),
            renderer=Renderer(),
            evaluator=Evaluator(tier=req.model),
            max_loops=MAX_LOOPS,
            error_threshold=ERROR_THRESHOLD,
            image_searcher=ImageSearcher() if req.mode == "image_grounded" and not provided_target else None,
            provided_target_image=provided_target,
            seed_code=req.seed_code,
            base_prompt=req.base_prompt,
        )
        return loop.run(
            message_queue=session.message_queue,
            pause_event=session.pause_event,
            stop_event=session.stop_event,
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


@app.get("/api/run/{run_id}/stream")
async def resume_run_stream(run_id: str, request: Request) -> StreamingResponse:
    """Re-attach to an in-flight (or just-finished) run's event stream.

    Lets a client that dropped mid-run resume without starting a new run. The
    client passes the id of the last event it saw via the `Last-Event-ID` header
    (standard SSE) or a `last_event_id` query param; buffered events after that
    id are replayed, then the live stream continues. 404 if the run's stream is
    unknown or has already expired."""
    last_event_id = 0
    header_id = request.headers.get("Last-Event-ID")
    query_id = request.query_params.get("last_event_id")
    if header_id and header_id.isdigit():
        last_event_id = int(header_id)
    elif query_id and query_id.isdigit():
        last_event_id = int(query_id)

    generator = await resume_stream(run_id, last_event_id)
    if generator is None:
        raise HTTPException(status_code=404, detail="Run stream not found or expired")

    return StreamingResponse(
        generator,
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
    # Wake a paused loop so the queued revision resumes the run.
    session.pause_event.set()
    return {"ok": True, "queued": True}


@app.post("/api/run/{run_id}/stop")
async def stop_run(run_id: str) -> dict:
    """Hard-stop an active run: halt the prompting loop immediately."""
    session = get_session(run_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Run not found")
    session.stop_event.set()
    # Wake a paused loop so it observes the stop instead of blocking forever.
    session.pause_event.set()
    return {"ok": True}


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
async def render_code(
    req: RenderRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict:
    """Render user-edited p5.js code and return the image. No LLM calls.

    Requires an authenticated user, bounds the payload size, and rate-limits
    per user (falling back to client IP) since it runs arbitrary code in
    headless Chromium.
    """
    content_length = request.headers.get("content-length")
    if content_length is not None and content_length.isdigit() and int(content_length) > MAX_RENDER_CODE_BYTES:
        raise HTTPException(status_code=413, detail="Request payload too large")
    if len(req.code.encode("utf-8")) > MAX_RENDER_CODE_BYTES:
        raise HTTPException(status_code=413, detail="Sketch code too large")

    rate_key = str(user.get("user_id") or (request.client.host if request.client else "anonymous"))
    if not _render_limiter.allow(rate_key):
        raise HTTPException(status_code=429, detail="Too many render requests; please slow down")

    def _render():
        # Share the global cap with agent runs so a standalone render can't push
        # the box past MAX_CONCURRENT_RUNS live Chromium browsers.
        with run_slot("render"):
            renderer = Renderer()
            return renderer.render(req.code)

    result = await asyncio.get_running_loop().run_in_executor(None, _render)
    return {
        "image": result.image_data_url,
        "errors": result.errors,
        "ok": result.ok,
        "is_animated": result.is_animated,
    }


# ---------------------------------------------------------------------------
# Serve the built frontend (single-container deploy). In development this is
# skipped (the Vite dev server serves the SPA); in the Docker image the build
# output is copied to FRONTEND_DIST and served same-origin from here.
# ---------------------------------------------------------------------------
_FRONTEND_DIST = Path(
    os.getenv(
        "FRONTEND_DIST",
        str(Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"),
    )
)

if _FRONTEND_DIST.is_dir():
    _assets_dir = _FRONTEND_DIST / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=_assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str) -> FileResponse:
        """Serve static files when they exist, otherwise the SPA index so that
        client-side routes (e.g. /dashboard) resolve. API paths are excluded."""
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = _FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(_FRONTEND_DIST / "index.html")
