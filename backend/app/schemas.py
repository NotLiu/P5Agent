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
ModelId = Literal["claude-opus", "claude-sonnet", "claude-haiku"]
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


class GenerateRequest(BaseModel):
    prompt: str
    model: ModelId = "claude-haiku"
    mode: RunMode = "prompt_only"
    target_image_data_url: Optional[str] = None


class GenerateResponse(BaseModel):
    code: str
    tokens: int
    target_image: Optional[str] = None


class EvaluateRequest(BaseModel):
    prompt: str
    render_image: str  # data URL from client canvas capture
    target_image: Optional[str] = None  # data URL for image_grounded mode


class EvaluateResponse(BaseModel):
    error: float
    similarity: float
    feedback: str
    tokens: int


class ReviseRequest(BaseModel):
    prompt: str
    code: str
    feedback: str
    model: ModelId = "claude-haiku"
    feedback_history: Optional[list[dict]] = None
    user_message: Optional[str] = None
    has_target_image: bool = False


class ReviseResponse(BaseModel):
    code: str
    tokens: int


class SaveSketchRequest(BaseModel):
    prompt: str
    mode: str
    model: str
    token_usage: int
    status: str
    error: float
    p5_code: str
    target_image_url: Optional[str] = None
    render_image_url: Optional[str] = None
    iterations: Optional[list[dict]] = None
    event_log: Optional[list[dict]] = None
