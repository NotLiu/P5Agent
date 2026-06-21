"""
main.py

The FastAPI app with stateless agent endpoints, auth routes, and sketch routes.

    POST /api/generate   -> GenerateResponse
    POST /api/evaluate   -> EvaluateResponse
    POST /api/revise     -> ReviseResponse
"""

from __future__ import annotations

import asyncio
import logging

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .auth import get_optional_user
from .config import resolve_model
from .providers.code_generator import CodeGenerator
from .providers.evaluator import Evaluator
from .providers.image_search import ImageSearcher
from .routes.auth_routes import router as auth_router
from .routes.sketch_routes import router as sketch_router
from .schemas import (
    EvaluateRequest,
    EvaluateResponse,
    GenerateRequest,
    GenerateResponse,
    ReviseRequest,
    ReviseResponse,
)

logger = logging.getLogger(__name__)

app = FastAPI(title="P5Agent Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register route modules
app.include_router(auth_router)
app.include_router(sketch_router)


@app.get("/api/health")
def health() -> dict:
    return {"ok": True}


@app.post("/api/generate")
async def generate(req: GenerateRequest, user: dict | None = Depends(get_optional_user)):
    """Generate initial p5.js code from a prompt. Stateless."""
    model_id = resolve_model(req.model)
    gen = CodeGenerator(model=model_id)
    code, tokens = await asyncio.get_event_loop().run_in_executor(None, gen.generate, req.prompt)

    target_image = None
    if req.mode == "image_grounded":
        if req.target_image_data_url:
            target_image = req.target_image_data_url
        else:
            searcher = ImageSearcher()
            target_image = await asyncio.get_event_loop().run_in_executor(None, searcher.search, req.prompt)

    return GenerateResponse(code=code, tokens=tokens, target_image=target_image)


@app.post("/api/evaluate")
async def evaluate(req: EvaluateRequest):
    """Evaluate a rendered sketch against the prompt. Stateless."""
    ev = Evaluator()
    result = await asyncio.get_event_loop().run_in_executor(
        None, ev.evaluate, req.prompt, req.render_image, req.target_image
    )
    return EvaluateResponse(
        error=result.error,
        similarity=result.similarity,
        feedback=result.feedback,
        tokens=result.tokens,
    )


@app.post("/api/revise")
async def revise(req: ReviseRequest):
    """Revise p5.js code based on feedback. Stateless."""
    model_id = resolve_model(req.model)
    gen = CodeGenerator(model=model_id)
    code, tokens = await asyncio.get_event_loop().run_in_executor(
        None,
        lambda: gen.revise(
            req.prompt, req.code, req.feedback,
            feedback_history=req.feedback_history,
            user_message=req.user_message,
            has_target_image=req.has_target_image,
        ),
    )
    return ReviseResponse(code=code, tokens=tokens)
