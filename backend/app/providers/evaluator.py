"""
evaluator.py

Vision-based feedback for the agent loop. Uses Claude to judge the rendered sketch.

Two modes:
  - prompt_only: compares render against the text prompt
  - image_grounded: compares render against BOTH the text prompt AND a target image

Returns an EvalResult with:
  - similarity in [0,1]  (1 = perfect match)
  - error = 1 - similarity   (this is what the COMPARE event reports)
  - feedback: specific, actionable critique to feed into the next REVISE

Token optimisation: the system prompt and (in image-grounded mode) the target
image are marked with `cache_control` so Anthropic's prompt caching reuses them
across iterations instead of re-counting the full input tokens each time.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from typing import Literal

from anthropic import Anthropic
from anthropic.types import Message

from ..config import (
    EVALUATOR_MODEL,
    MODEL_MAP,
    OPENCODE_GO_API_KEY,
    OPENCODE_GO_BASE_URL,
    OPENCODE_GO_EVALUATOR_MODEL,
    is_opencode_go_model,
    is_opencode_go_vision_model,
)
from ..util import first_text_block
from . import clip_metric

logger = logging.getLogger(__name__)

# Native Anthropic client (used for the Claude tiers).
client = Anthropic()

# Second Anthropic-compatible client pointing at the Opencode Go endpoint,
# mirroring code_generator.py. Built lazily so importing this module never
# requires the Opencode Go credentials.
_opencode_go_client: Anthropic | None = None


def _get_opencode_go_client() -> Anthropic:
    global _opencode_go_client
    if _opencode_go_client is None:
        _opencode_go_client = Anthropic(
            base_url=OPENCODE_GO_BASE_URL,
            api_key=OPENCODE_GO_API_KEY,
        )
    return _opencode_go_client


_EVAL_SYSTEM_PROMPT_ONLY = (
    "You are a strict visual judge. You are shown a text prompt describing a desired "
    "image and a rendered image produced by a p5.js sketch. Score how well the render "
    "matches the prompt and report it by calling the report_evaluation tool.\n\n"
    "Judge these dimensions:\n"
    "- SUBJECTS: are the key subjects implied by the prompt all present and recognizable?\n"
    "- FOCAL CLARITY: is there a clear focal hierarchy, or is the image noisy/cluttered "
    "with too many competing elements? Penalize clutter.\n"
    "- OVERLAP & OCCLUSION: are elements layered correctly — do nearer objects cleanly "
    "occlude farther ones, with no unintended overlaps, interpenetration, or "
    "wrong front/back ordering? Is the primary subject unobstructed? Penalize "
    "incorrect or accidental overlaps.\n"
    "- DEPTH: does the scene read as 3D space (overlap, relative scale, horizon, "
    "fg/mid/bg layering, atmospheric perspective), or is it flat? Reward convincing "
    "depth; penalize flatness.\n"
    "- COLOR: do palette and contrast match the prompt's mood?\n\n"
    "Write `feedback` as a TARGETED list, not a vague paragraph:\n"
    "1. List each KEY SUBJECT/FEATURE the prompt implies and mark it "
    "present-and-correct, WEAK, or MISSING.\n"
    "2. For each weak/missing one, name it explicitly (using the prompt's own "
    "vocabulary) and give ONE concrete change to fix it. For overlap problems, "
    "say which element should move in FRONT of or BEHIND which.\n"
    "3. End with the SINGLE highest-impact change for the next iteration.\n\n"
    "`score` is a float 0..1 (0 = no match, 1 = perfect). Be critical: reserve scores "
    "above 0.85 for renders that genuinely capture the prompt's subjects, focal "
    "clarity, correct layering, depth, and colors.\n\n"
    "Additionally, populate the `elements` array in the tool call: for each "
    "`// @element:` block in the sketch's source code (names listed in the prompt), "
    "report its short-name and whether it is `ok`, `weak`, or `missing`. For "
    "weak/missing elements, include a one-line `fix` describing exactly what to "
    "change.\n\n"
    "If the overall composition or z-ordering is fundamentally wrong and cannot be "
    "fixed by editing individual elements, set `structural_issue` to a short "
    "description; otherwise omit it."
)

_EVAL_SYSTEM_IMAGE_GROUNDED = (
    "You are a strict visual judge. You are shown: (1) a text prompt, (2) a target "
    "reference image generated from that prompt, and (3) a rendered p5.js sketch. "
    "Score how well the sketch captures the subjects, composition, depth, and colors "
    "of BOTH the prompt and the target image.\n\n"
    "Judge these dimensions vs. the target:\n"
    "- SUBJECTS: are all key subjects present and recognizable?\n"
    "- COMPOSITION & FOCAL CLARITY: does the arrangement match the target with a clear "
    "focal hierarchy? Penalize clutter / too many competing elements.\n"
    "- SHAPE: do major geometric forms match the target's proportions?\n"
    "- OVERLAP & OCCLUSION / LAYERING: do objects relate (overlap, adjacency, "
    "centering) and order (foreground/background) as in the target? Do nearer "
    "objects cleanly occlude farther ones, with no unintended overlaps, "
    "interpenetration, or wrong front/back ordering? Penalize incorrect or "
    "accidental overlaps and obstruction of the primary subject.\n"
    "- DEPTH: does the sketch read as 3D space (overlap, relative scale, atmospheric "
    "perspective) like the target, or is it flat? Reward depth; penalize flatness.\n"
    "- COLOR: palette and contrast vs. the target.\n\n"
    "Write `feedback` as a TARGETED list, not a vague paragraph:\n"
    "1. List each key subject/feature and mark it present-and-correct, WEAK, or "
    "MISSING vs. the target.\n"
    "2. For each weak/missing one, name it explicitly and give ONE concrete change. "
    "For overlap problems, say which element should move in FRONT of or BEHIND which.\n"
    "3. End with the SINGLE highest-impact change for the next iteration.\n\n"
    "Report via the report_evaluation tool with `score` (float 0..1) and `feedback`. "
    "Be critical: reserve scores above 0.85 for renders that genuinely match the "
    "target's subjects, layout, correct layering, depth, and colors.\n\n"
    "Additionally, populate the `elements` array in the tool call: for each "
    "`// @element:` block in the sketch's source code (names listed in the prompt), "
    "report its short-name and whether it is `ok`, `weak`, or `missing`. For "
    "weak/missing elements, include a one-line `fix` describing exactly what to "
    "change.\n\n"
    "If the overall composition or z-ordering is fundamentally wrong and cannot be "
    "fixed by editing individual elements, set `structural_issue` to a short "
    "description; otherwise omit it."
)

# Forced structured output: the evaluator must call this tool, so `score` and
# `feedback` are always returned as a parseable object instead of free-form text
# we have to regex out of the reply.
_EVAL_TOOL_NAME = "report_evaluation"
_EVAL_TOOL = {
    "name": _EVAL_TOOL_NAME,
    "description": (
        "Report the perceptual-match score and actionable feedback for the "
        "rendered p5.js sketch."
    ),
    "input_schema": {
        "type": "object",
        "properties": {
            "score": {
                "type": "number",
                "description": (
                    "How well the render matches the prompt (and target image, if "
                    "given): 0.0 = no match, 1.0 = perfect match."
                ),
            },
            "feedback": {
                "type": "string",
                "description": (
                    "Specific, concrete critique of what to change in the drawing "
                    "to better match the prompt."
                ),
            },
            "elements": {
                "type": "array",
                "description": (
                    "Per-element verdict. For each @element marker in the p5.js "
                    "code, report whether it is ok, weak, or missing vs. the "
                    "prompt/target. Use the exact short-name from the marker."
                ),
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {
                            "type": "string",
                            "description": "The @element short-name.",
                        },
                        "status": {
                            "type": "string",
                            "enum": ["ok", "weak", "missing"],
                            "description": (
                                "ok = correct, weak = present but needs work, "
                                "missing = not rendered."
                            ),
                        },
                        "fix": {
                            "type": "string",
                            "description": (
                                "One concrete change to fix (weak/missing only)."
                            ),
                        },
                    },
                    "required": ["name", "status"],
                },
            },
            "structural_issue": {
                "type": "string",
                "description": (
                    "If the overall composition or z-ordering is fundamentally "
                    "wrong and individual element fixes won't suffice, describe "
                    "the issue here. Omit when element-level fixes are sufficient."
                ),
            },
        },
        "required": ["score", "feedback"],
    },
}

# Headroom so a model's reasoning preamble plus the long feedback string can't
# get truncated mid-object into invalid JSON (was 512).
_EVAL_MAX_TOKENS = 2048

# Neutral score used only if the model returns output we cannot parse at all.
# A parse failure must NOT masquerade as a 'terrible render' (error 1.0) and
# trigger needless revises, so we fall back to a neutral 0.5 and log it.
_FALLBACK_SCORE = 0.5

# Pre-built cacheable system blocks for each mode.
_SYSTEM_PROMPT_ONLY_BLOCKS = [
    {
        "type": "text",
        "text": _EVAL_SYSTEM_PROMPT_ONLY,
        "cache_control": {"type": "ephemeral"},
    }
]

_SYSTEM_IMAGE_GROUNDED_BLOCKS = [
    {
        "type": "text",
        "text": _EVAL_SYSTEM_IMAGE_GROUNDED,
        "cache_control": {"type": "ephemeral"},
    }
]


@dataclass
class ElementVerdict:
    """Per-element judgement returned by the evaluator."""

    name: str
    status: Literal["ok", "weak", "missing"]
    fix: str | None = None


@dataclass
class EvalResult:
    similarity: float
    error: float
    feedback: str
    tokens: int
    # Source of the numeric similarity/error: "clip" when the deterministic
    # ONNX CLIP metric supplied it (image_grounded with a target image and the
    # model available), otherwise "llm" (the non-deterministic vision judge).
    # The textual `feedback` always comes from the LLM regardless.
    metric: str = "llm"
    elements: list[ElementVerdict] = field(default_factory=list)
    structural_issue: str | None = None


def _extract_json(text: str) -> dict | None:
    """Pull the first JSON object out of the model's reply (lenient).

    Returns None when no parseable object is present so the caller can apply a
    neutral fallback instead of inventing a 0.0 score.
    """
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if not match:
        return None
    try:
        return json.loads(match.group(0))
    except json.JSONDecodeError:
        return None


_VALID_STATUSES = {"ok", "weak", "missing"}


def _parse_element_verdicts(data: dict | None) -> list[ElementVerdict]:
    """Extract per-element verdicts from the tool call payload.

    Returns an empty list when elements are absent or malformed, so the caller
    can fall back to full-regen without crashing.
    """
    if not data:
        return []
    raw = data.get("elements")
    if not isinstance(raw, list):
        return []
    verdicts: list[ElementVerdict] = []
    for el in raw:
        if not isinstance(el, dict):
            continue
        name = el.get("name")
        status = el.get("status")
        if not isinstance(name, str) or status not in _VALID_STATUSES:
            continue
        verdicts.append(ElementVerdict(
            name=name,
            status=status,
            fix=el.get("fix") if isinstance(el.get("fix"), str) else None,
        ))
    return verdicts


def _coerce_score(data: dict | None) -> float | None:
    """Return a clamped 0..1 float score from a payload, or None if absent/invalid."""
    if not data or "score" not in data:
        return None
    try:
        score = float(data["score"])
    except (TypeError, ValueError):
        return None
    return max(0.0, min(1.0, score))


class Evaluator:
    """Vision judge for the agent loop.

    The evaluator must run through the SAME endpoint as the selected model
    tier, mirroring ``code_generator.py``. When *tier* is an Opencode Go tier
    the vision call goes to the Opencode Go endpoint (billed to the Opencode
    account); otherwise it uses the native Anthropic client + ``EVALUATOR_MODEL``.
    This prevents the validation step from silently hitting the credit-less
    native Anthropic account when the user selected an Opencode Go tier.

    For Opencode Go tiers the evaluator prefers the *selected* model itself, but
    the evaluation is a VISION call: tiers whose model rejects image input (e.g.
    ``qwen3.7-max``) fall back to ``OPENCODE_GO_EVALUATOR_MODEL`` on the same
    endpoint rather than failing the COMPARE step.
    """

    def __init__(self, tier: str = "", *, model: str | None = None) -> None:
        self._is_opencode = is_opencode_go_model(tier)
        if self._is_opencode:
            self._client = _get_opencode_go_client()
            if model:
                self.model = model
            elif is_opencode_go_vision_model(tier):
                # The selected model accepts image input — evaluate with it.
                self.model = MODEL_MAP[tier]
            else:
                # Selected model is not multimodal; use the vision fallback.
                self.model = OPENCODE_GO_EVALUATOR_MODEL
        else:
            self._client = client
            self.model = model or EVALUATOR_MODEL

    def evaluate(
        self,
        prompt: str,
        render_data_url: str,
        target_data_url: str | None = None,
        *,
        element_names: list[str] | None = None,
    ) -> EvalResult:
        """Evaluate how well the render matches the prompt (and optionally a target image).

        When *target_data_url* is supplied the target image is placed first in the
        message and tagged with ``cache_control`` so Anthropic's prompt caching
        reuses the ~1 590-token image encoding across iterations instead of
        billing it as new input each time.

        When *element_names* is provided, the list is appended to the prompt so
        the evaluator can map its visual assessment to the code's ``@element``
        blocks and return per-element verdicts.
        """
        render_header, render_b64 = render_data_url.split(",", 1)
        render_media = render_header.split(";")[0].removeprefix("data:") or "image/png"

        element_hint = ""
        if element_names:
            element_hint = (
                "\n\nThe sketch defines these @element blocks: "
                + ", ".join(element_names)
                + ". Use these exact names in the `elements` array."
            )

        if target_data_url:
            # Image-grounded: target image comes first (cacheable prefix).
            target_header, target_b64 = target_data_url.split(",", 1)
            target_media = target_header.split(";")[0].removeprefix("data:") or "image/png"

            content: list[dict] = [
                {"type": "text", "text": f"Prompt: {prompt}{element_hint}\n\nTarget reference image:"},
                {
                    "type": "image",
                    "source": {"type": "base64", "media_type": target_media, "data": target_b64},
                    "cache_control": {"type": "ephemeral"},
                },
                {"type": "text", "text": "Rendered p5.js sketch:"},
                {
                    "type": "image",
                    "source": {"type": "base64", "media_type": render_media, "data": render_b64},
                },
            ]
            system = _SYSTEM_IMAGE_GROUNDED_BLOCKS
        else:
            # Prompt-only: just the render image.
            content = [
                {"type": "text", "text": f"Prompt: {prompt}{element_hint}\n\nRendered sketch:"},
                {
                    "type": "image",
                    "source": {"type": "base64", "media_type": render_media, "data": render_b64},
                },
            ]
            system = _SYSTEM_PROMPT_ONLY_BLOCKS

        resp = self._client.messages.create(
            model=self.model,
            max_tokens=_EVAL_MAX_TOKENS,
            temperature=0,
            system=system,
            messages=[{"role": "user", "content": content}],
            tools=[_EVAL_TOOL],
            tool_choice={"type": "tool", "name": _EVAL_TOOL_NAME},
        )
        tokens = resp.usage.input_tokens + resp.usage.output_tokens

        score, feedback, elements, structural_issue = self._parse_eval(resp)
        metric = "llm"

        # In image_grounded mode prefer the DETERMINISTIC CLIP cosine similarity
        # for the numeric score/error (same render+target -> same score every
        # run), while keeping the LLM's textual feedback. Falls back to the LLM
        # score when CLIP is unavailable (no onnxruntime/model) or can't embed.
        if target_data_url:
            clip_score = clip_metric.similarity(target_data_url, render_data_url)
            if clip_score is not None:
                score = clip_score
                metric = "clip"

        return EvalResult(
            similarity=score,
            error=1.0 - score,
            feedback=feedback,
            tokens=tokens,
            metric=metric,
            elements=elements,
            structural_issue=structural_issue,
        )

    @staticmethod
    def _parse_eval(
        resp: Message,
    ) -> tuple[float, str, list[ElementVerdict], str | None]:
        """Extract (score, feedback, element_verdicts, structural_issue).

        Prefers the forced ``report_evaluation`` tool_use block (structured
        output, always valid). Falls back to a lenient JSON parse of a text
        block for any model/path that returned prose instead. If nothing is
        parseable, logs it and returns a neutral score so a parse failure never
        masquerades as a 'terrible render' (error 1.0) and triggers needless
        revises.
        """
        data: dict | None = None
        for block in resp.content:
            if block.type == "tool_use" and block.name == _EVAL_TOOL_NAME:
                # `input` is normally a parsed dict; some models stream it back
                # as a JSON string, so accept that form too.
                raw = block.input
                if isinstance(raw, str):
                    try:
                        raw = json.loads(raw)
                    except json.JSONDecodeError:
                        raw = None
                if isinstance(raw, dict):
                    data = raw
                break

        text = first_text_block(resp.content) or ""
        if data is None:
            # No usable tool call (older/non-tool model, or a truncated call) —
            # try to recover a JSON object from a text block.
            data = _extract_json(text)

        elements = _parse_element_verdicts(data)
        structural_issue: str | None = None
        if data:
            raw_si = data.get("structural_issue")
            if isinstance(raw_si, str) and raw_si.strip():
                structural_issue = raw_si.strip()

        score = _coerce_score(data)
        if score is None:
            logger.warning(
                "Evaluator produced no parseable score; using neutral fallback "
                "%.2f (stop_reason=%r). Raw text: %r",
                _FALLBACK_SCORE,
                resp.stop_reason,
                text[:500],
            )
            feedback = ""
            if data is not None:
                feedback = str(data.get("feedback", "")).strip()
            feedback = feedback or text.strip() or "Evaluator returned no parseable feedback."
            return _FALLBACK_SCORE, feedback, elements, structural_issue

        feedback = str(data.get("feedback", "")).strip() or "No feedback provided."
        return score, feedback, elements, structural_issue
