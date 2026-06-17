"""
config.py  (PROVIDED)

Central settings: which real Claude model each UI tier maps to, the loop ceiling,
and the convergence threshold. These mirror the frontend's INITIAL_STATE
(maxLoops=10, errorThreshold=0.2) so the UI readouts line up with the backend.
"""

from __future__ import annotations

import os

from dotenv import load_dotenv

load_dotenv()

# Map the UI's ModelId tiers -> concrete model ids available on this account.
# (Discovered via `client.models.list()` — adjust if your access differs.)
MODEL_MAP: dict[str, str] = {
    "claude-opus": "claude-opus-4-8",
    "claude-sonnet": "claude-sonnet-4-5-20250929",
    "claude-haiku": "claude-haiku-4-5-20251001",
}

DEFAULT_MODEL_TIER = "claude-haiku"

# The model used by the vision Evaluator. Any Claude 4.x model is multimodal;
# Haiku keeps the per-loop evaluation cheap.
EVALUATOR_MODEL = "claude-haiku-4-5-20251001"

MAX_TOKENS = 4096

# Loop control — must match the frontend INITIAL_STATE for the meters to agree.
MAX_LOOPS = 5
ERROR_THRESHOLD = 0.2

# Conversational revision settings
REVISION_EXTRA = 2   # extra iterations added when user sends a revision message
HARD_CAP = 15        # absolute maximum iterations regardless of revisions

# Canvas size used by the renderer (and suggested to the model).
CANVAS_SIZE = 512


def resolve_model(tier: str) -> str:
    """Turn a UI tier ('claude-sonnet') into a concrete model id."""
    return MODEL_MAP.get(tier, MODEL_MAP[DEFAULT_MODEL_TIER])
