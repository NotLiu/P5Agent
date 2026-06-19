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
import re
from dataclasses import dataclass

from anthropic import Anthropic

from ..config import EVALUATOR_MODEL

client = Anthropic()

_EVAL_SYSTEM_PROMPT_ONLY = (
    "You are a strict visual judge. You are shown a text prompt describing a desired "
    "image and a rendered image produced by a p5.js sketch. Score how well the render "
    "matches the prompt. Respond with ONLY a JSON object of the form "
    '{"score": <float 0..1>, "feedback": "<specific, concrete critique of what to '
    'change in the drawing to better match the prompt>"}. Be critical: reserve scores '
    "above 0.85 for renders that genuinely capture the prompt's subject, composition, "
    "and colors."
)

_EVAL_SYSTEM_IMAGE_GROUNDED = (
    "You are a strict visual judge. You are shown: (1) a text prompt, (2) a target "
    "reference image generated from that prompt, and (3) a rendered p5.js sketch. "
    "Score how well the sketch captures the composition, colors, and subject of BOTH "
    "the prompt and the target image. In your feedback, specifically address:\n"
    "- COMPOSITION differences: how elements are positioned/arranged vs. the target\n"
    "- SHAPE accuracy: whether major geometric forms match the target's proportions\n"
    "- SPATIAL RELATIONSHIPS: how objects relate to each other compared to the target\n"
    "- LAYERING: whether foreground/background ordering matches\n"
    "Respond with ONLY a JSON object of the form "
    '{"score": <float 0..1>, "feedback": "<specific, concrete critique addressing '
    'composition, shapes, spatial layout, and colors — what to change in the sketch '
    'to better match the target image and prompt>"}. Be critical: '
    "reserve scores above 0.85 for renders that genuinely match the target's layout, "
    "colors, and subjects."
)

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
class EvalResult:
    similarity: float
    error: float
    feedback: str
    tokens: int


def _extract_json(text: str) -> dict:
    """Pull the first JSON object out of the model's reply (lenient)."""
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if not match:
        return {"score": 0.0, "feedback": text.strip() or "No feedback returned."}
    try:
        return json.loads(match.group(0))
    except json.JSONDecodeError:
        return {"score": 0.0, "feedback": text.strip()}


class Evaluator:
    def __init__(self, model: str = EVALUATOR_MODEL) -> None:
        self.model = model

    def evaluate(
        self, prompt: str, render_data_url: str, target_data_url: str | None = None
    ) -> EvalResult:
        """Evaluate how well the render matches the prompt (and optionally a target image).

        When *target_data_url* is supplied the target image is placed first in the
        message and tagged with ``cache_control`` so Anthropic's prompt caching
        reuses the ~1 590-token image encoding across iterations instead of
        billing it as new input each time.
        """
        render_header, render_b64 = render_data_url.split(",", 1)
        render_media = render_header.split(";")[0].removeprefix("data:") or "image/png"

        if target_data_url:
            # Image-grounded: target image comes first (cacheable prefix).
            target_header, target_b64 = target_data_url.split(",", 1)
            target_media = target_header.split(";")[0].removeprefix("data:") or "image/png"

            content: list[dict] = [
                {"type": "text", "text": f"Prompt: {prompt}\n\nTarget reference image:"},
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
                {"type": "text", "text": f"Prompt: {prompt}\n\nRendered sketch:"},
                {
                    "type": "image",
                    "source": {"type": "base64", "media_type": render_media, "data": render_b64},
                },
            ]
            system = _SYSTEM_PROMPT_ONLY_BLOCKS

        resp = client.messages.create(
            model=self.model,
            max_tokens=512,
            system=system,
            messages=[{"role": "user", "content": content}],
        )
        text = resp.content[0].text
        tokens = resp.usage.input_tokens + resp.usage.output_tokens

        data = _extract_json(text)
        score = float(data.get("score", 0.0))
        score = max(0.0, min(1.0, score))
        feedback = str(data.get("feedback", "")).strip() or "No feedback provided."

        return EvalResult(
            similarity=score,
            error=1.0 - score,
            feedback=feedback,
            tokens=tokens,
        )
