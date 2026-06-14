"""
main.py  (PROVIDED)

The FastAPI app and the single streaming endpoint the frontend talks to:

    POST /api/run   body: { prompt, model, mode }   -> text/event-stream of StageEvents

The route just wires the request to your AgentLoop and streams whatever it yields.
The agent logic lives in app/agent/loop.py + app/providers/code_generator.py.
"""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from .agent.loop import AgentLoop
from .config import ERROR_THRESHOLD, MAX_LOOPS, resolve_model
from .providers.code_generator import CodeGenerator
from .providers.evaluator import Evaluator
from .providers.renderer import Renderer
from .schemas import RunRequest
from .sse import stream_events

app = FastAPI(title="P5Agent Backend")

# The Vite dev server runs on 5173; allow it to call us during development.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict:
    return {"ok": True}


@app.post("/api/run")
async def run(req: RunRequest) -> StreamingResponse:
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
        )
        return loop.run()

    return StreamingResponse(
        stream_events(make_loop),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
