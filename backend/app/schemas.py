"""
schemas.py  (PROVIDED)

The wire contract. `StageEvent` mirrors the TypeScript interface in
frontend/src/types.ts EXACTLY (same field names, same optional-ness), so the SSE
stream the backend emits drops straight into the existing UI state machine.
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel

Stage = Literal[
    "GENERATE_IMAGE",
    "GENERATE_CODE",
    "RENDER",
    "COMPARE",
    "REVISE",
    "DONE",
    "PAUSED",
    "RESUMED",
    "REVISION_QUEUED",
]

RunStatus = Literal["converged", "max_loops"]
ModelId = Literal[
    "claude-opus", "claude-sonnet", "claude-haiku",
    "gpt-4.1", "gpt-4.1-mini", "gpt-4o",
    "gemini-2.5-pro", "gemini-2.5-flash",
    "groq-llama4",
]
RunMode = Literal["image_grounded", "prompt_only"]


class StagePayload(BaseModel):
    targetImage: Optional[str] = None  # data URL (image_grounded only)
    render: Optional[str] = None       # data URL (RENDER)
    code: Optional[str] = None         # p5.js source (GENERATE_CODE / REVISE)
    message: Optional[str] = None      # human-readable note


class StageEvent(BaseModel):
    stage: Stage
    iteration: int
    tokens: int
    error: Optional[float] = None
    similarity: Optional[float] = None
    status: Optional[RunStatus] = None
    payload: Optional[StagePayload] = None
    maxLoops: Optional[int] = None
    runId: Optional[str] = None


class RunRequest(BaseModel):
    prompt: str
    model: ModelId = "claude-haiku"
    mode: RunMode = "prompt_only"
    target_image_data_url: Optional[str] = None


class RenderRequest(BaseModel):
    code: str
