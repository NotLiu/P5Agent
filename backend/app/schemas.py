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
    "QUEUED",
    "QUEUE_CLEARED",
]

RunStatus = Literal["converged", "max_loops", "stopped", "error"]
ModelId = Literal[
    "claude-opus", "claude-sonnet", "claude-haiku",
    "minimax-m3", "minimax-m2.7", "minimax-m2.5",
    "qwen3.7-max", "qwen3.7-plus", "qwen3.6-plus",
]
RunMode = Literal["image_grounded", "prompt_only"]


class StagePayload(BaseModel):
    targetImage: Optional[str] = None  # data URL (image_grounded only)
    render: Optional[str] = None       # data URL (RENDER)
    code: Optional[str] = None         # p5.js source (GENERATE_CODE / REVISE)
    message: Optional[str] = None      # human-readable note
    queue_position: Optional[int] = None  # position in the run queue (QUEUED)
    queue_total: Optional[int] = None     # total queued runs (QUEUED)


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
    model: ModelId = "minimax-m3"
    mode: RunMode = "prompt_only"
    target_image_data_url: Optional[str] = None
    # Continuation (revise-after-completion): seed the run with a finished
    # sketch's code instead of cold-generating. base_prompt is the prior sketch
    # description (original + accumulated revisions); it is combined with the new
    # `prompt` to form the evolved goal the run is judged/revised against.
    seed_code: Optional[str] = None
    base_prompt: Optional[str] = None


class RenderRequest(BaseModel):
    code: str
