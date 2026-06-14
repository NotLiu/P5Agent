"""
evaluator.py  (PROVIDED)

The feedback signal for PROMPT-ONLY mode. Since there is no target image to diff
against, we use Claude's VISION to judge the render: "here is the user's prompt and
here is the rendered sketch — how well do they match, 0..1, and what's wrong?"

Returns an EvalResult with:
  - similarity in [0,1]  (1 = perfect match)
  - error = 1 - similarity   (this is what the COMPARE event reports)
  - feedback: specific, actionable critique to feed into the next REVISE

This is the visual analog of the CLI lab's check feedback. In image_grounded mode
(later) this gets swapped for CLIP cosine similarity against the generated target.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass

from anthropic import Anthropic

from ..config import EVALUATOR_MODEL

client = Anthropic()

_EVAL_SYSTEM = (
    "You are a strict visual judge. You are shown a text prompt describing a desired "
    "image and a rendered image produced by a p5.js sketch. Score how well the render "
    "matches the prompt. Respond with ONLY a JSON object of the form "
    '{"score": <float 0..1>, "feedback": "<specific, concrete critique of what to '
    'change in the drawing to better match the prompt>"}. Be critical: reserve scores '
    "above 0.85 for renders that genuinely capture the prompt's subject, composition, "
    "and colors."
)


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

    def evaluate(self, prompt: str, render_data_url: str) -> EvalResult:
        # data:image/png;base64,XXXX -> ("image/png", "XXXX")
        header, b64 = render_data_url.split(",", 1)
        media_type = header.split(";")[0].removeprefix("data:") or "image/png"

        resp = client.messages.create(
            model=self.model,
            max_tokens=512,
            system=_EVAL_SYSTEM,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": f"Prompt: {prompt}\n\nRendered sketch:"},
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": media_type,
                                "data": b64,
                            },
                        },
                    ],
                }
            ],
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
