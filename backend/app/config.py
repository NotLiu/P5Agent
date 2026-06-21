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

# Map the UI's ModelId tiers -> concrete model ids.
MODEL_MAP: dict[str, str] = {
    # Anthropic (native API)
    "claude-opus": "claude-opus-4-8",
    "claude-sonnet": "claude-sonnet-4-5-20250929",
    "claude-haiku": "claude-haiku-4-5-20251001",
    # Opencode Go (Anthropic SDK-compatible endpoint)
    "minimax-m3": "minimax-m3",
    "minimax-m2.7": "minimax-m2.7",
    "minimax-m2.5": "minimax-m2.5",
    "qwen3.7-max": "qwen3.7-max",
    "qwen3.7-plus": "qwen3.7-plus",
    "qwen3.6-plus": "qwen3.6-plus",
}

DEFAULT_MODEL_TIER = "qwen3.7-max"

# Opencode Go Anthropic-compatible endpoint.
OPENCODE_GO_BASE_URL = "https://opencode.ai/zen/go"
OPENCODE_GO_API_KEY = os.getenv("OPENCODE_GO_API_KEY", "")

# Model tiers routed through the Opencode Go endpoint.
_OPENCODE_GO_TIERS: set[str] = {
    "minimax-m3", "minimax-m2.7", "minimax-m2.5",
    "qwen3.7-max", "qwen3.7-plus", "qwen3.6-plus",
}


def is_opencode_go_model(tier: str) -> bool:
    """True when the UI tier routes through the Opencode Go endpoint."""
    return tier in _OPENCODE_GO_TIERS

# The model used by the vision Evaluator on the native Anthropic API. Any
# Claude 4.x model is multimodal; Haiku keeps the per-loop evaluation cheap.
EVALUATOR_MODEL = "claude-haiku-4-5-20251001"

# The model used by the vision Evaluator when the selected tier routes through
# the Opencode Go endpoint. The Opencode Go tiers (qwen*/minimax-*) are not
# guaranteed to accept image inputs, and the evaluator MUST NOT fall back to the
# credit-less native Anthropic account. So vision evaluation for those tiers is
# routed to a designated multimodal model on the SAME Opencode Go endpoint
# (billed to the Opencode account). Claude Haiku 4.5 is multimodal, cheap, and
# served over the Anthropic-compatible endpoint. Override via env if needed.
OPENCODE_GO_EVALUATOR_MODEL = os.getenv("OPENCODE_GO_EVALUATOR_MODEL", "claude-haiku-4-5")

MAX_TOKENS = 4096
MAX_TOKENS_OPENCODE = 16384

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
