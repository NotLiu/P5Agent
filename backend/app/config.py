"""
config.py  (PROVIDED)

Central settings: which concrete model each UI tier maps to, the loop ceiling,
and the convergence threshold. These mirror the frontend's INITIAL_STATE
(maxLoops=5, errorThreshold=0.2) so the UI readouts line up with the backend.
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

DEFAULT_MODEL_TIER = "minimax-m3"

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


# Opencode Go tiers whose model genuinely perceives image input, verified live
# against the endpoint by sending a test image. The vision Evaluator can use the
# selected model directly for these. Excluded tiers fall back to
# OPENCODE_GO_EVALUATOR_MODEL:
#   - qwen3.7-max rejects image input outright (400 InvalidParameter);
#   - minimax-m2.7 / minimax-m2.5 accept the request but do NOT perceive the
#     images (they reply "no image provided"), so they are not usable for vision.
_OPENCODE_GO_VISION_TIERS: set[str] = {
    "minimax-m3", "qwen3.7-plus", "qwen3.6-plus",
}


def is_opencode_go_vision_model(tier: str) -> bool:
    """True when the Opencode Go tier's model accepts image input."""
    return tier in _OPENCODE_GO_VISION_TIERS

# The model used by the vision Evaluator on the native Anthropic API. Any
# Claude 4.x model is multimodal; Haiku keeps the per-loop evaluation cheap.
EVALUATOR_MODEL = "claude-haiku-4-5-20251001"

# Fallback vision model for the Evaluator when the selected Opencode Go tier is
# NOT multimodal (e.g. qwen3.7-max). When the selected tier IS vision-capable
# (see _OPENCODE_GO_VISION_TIERS) the evaluator uses the selected model itself;
# otherwise it uses this model on the SAME Opencode Go endpoint, so it never
# falls back to the credit-less native Anthropic account.
#
# NOTE: the Opencode Go endpoint serves ONLY its own non-Anthropic models
# (minimax-*, qwen*, glm-*, kimi-*, deepseek-*, etc.) — it does NOT serve any
# Claude model, so this id must be one of those, and must be multimodal:
# verified live, minimax-m3 accepts image input, whereas qwen3.7-max / glm-5 /
# deepseek-v4-pro reject it. Override via env if needed.
OPENCODE_GO_EVALUATOR_MODEL = os.getenv("OPENCODE_GO_EVALUATOR_MODEL", "minimax-m3")

MAX_TOKENS = 4096
MAX_TOKENS_OPENCODE = 16384

# Loop control — must match the frontend INITIAL_STATE for the meters to agree.
MAX_LOOPS = 5
ERROR_THRESHOLD = 0.2

# Conversational revision settings
REVISION_EXTRA = 2   # extra iterations added when user sends a revision message
HARD_CAP = 15        # absolute maximum iterations regardless of revisions


def _env_flag(name: str, default: bool = False) -> bool:
    return os.getenv(name, str(default)).strip().lower() in ("1", "true", "yes", "on")


# When True, the most recently rendered image is also passed into
# CodeGenerator.revise as an image content block (in addition to the evaluator's
# text feedback), so the actor can see what it produced instead of revising
# blind. On by default: the eval harness showed it converges in fewer iterations,
# which more than offsets the extra ~1,590-token vision tile per revision (lower
# total tokens and latency). Disable via REVISE_WITH_IMAGE=false if needed.
REVISE_WITH_IMAGE = _env_flag("REVISE_WITH_IMAGE", True)

# When True, the agent loop revises from the BEST-so-far iteration (hill
# climbing) instead of always revising from the LATEST one. The judge
# oscillates, so a regressed iteration (e.g. a runtime error spiking error to
# ~0.9) otherwise drags the next revision down. With this on, whenever the most
# recent iteration is WORSE than the best so far, the revision is seeded from
# best_code (and the best render image when REVISE_WITH_IMAGE is on) instead of
# the latest code; when the latest IS the best, behavior is unchanged. This only
# changes which code SEEDS the next revision — the best-so-far OUTPUT/persistence
# semantics are untouched. Default OFF: always reverting to best can reduce
# exploration/diversity, so we measure before defaulting it on. Enable via
# REVISE_FROM_BEST=true.
REVISE_FROM_BEST = _env_flag("REVISE_FROM_BEST", False)

# When True, the loop attempts TARGETED element-scoped revision instead of
# full-code regeneration. Only fires when the evaluator returns per-element
# verdicts, the code has @element markers, and no structural_issue is flagged.
# Falls back to full-regen automatically when conditions aren't met. Default OFF
# for non-destructive testing; enable via TARGETED_REVISION=true.
TARGETED_REVISION = _env_flag("TARGETED_REVISION", False)

# Canvas size used by the renderer (and suggested to the model).
CANVAS_SIZE = 512


def resolve_model(tier: str) -> str:
    """Turn a UI tier ('claude-sonnet') into a concrete model id."""
    return MODEL_MAP.get(tier, MODEL_MAP[DEFAULT_MODEL_TIER])
