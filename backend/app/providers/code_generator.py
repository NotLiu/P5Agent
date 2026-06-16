"""
code_generator.py  —  *** YOUR IMPLEMENTATION (the agent's "actor") ***

This is the Phase-2 sequel to your CLI lab's CodeGenerator stub: same shape, but
now it writes p5.js sketches and revises them from VISUAL feedback.

You implement three things:
  1. SYSTEM_PROMPT       — the role + output contract for a p5.js coding agent
  2. generate(prompt)    — first sketch from the prompt alone        (iteration 0)
  3. revise(...)         — a better sketch, given the previous code +
                           the evaluator's feedback (+ optionally the render image)

Provided for you:
  - `client`            the Anthropic SDK client
  - `parse_code_block`  pulls code out of a ```...``` fence (from app/util.py)
  - `self.model`        the concrete model id to call

Both methods must return a tuple: (code: str, tokens_used: int).

-----------------------------------------------------------------------------
CONCEPTUAL NOTES
-----------------------------------------------------------------------------
- The SYSTEM_PROMPT is where you pin the OUTPUT CONTRACT. The renderer runs your
  code in a browser that already loaded p5.js, so you want a self-contained sketch
  that calls createCanvas(512, 512) and draws in setup()/draw() — and NOTHING but a
  single ```javascript code block, so parse_code_block works.

- revise() is the agentic step: you feed the model its own previous code plus the
  critique, exactly like the lab fed back the failing test output. Including the
  rendered image (vision) makes the feedback far stronger — see the commented
  image-block example below; it's optional but recommended.
"""

from __future__ import annotations

from anthropic import Anthropic

from ..config import CANVAS_SIZE, MAX_TOKENS
from ..util import parse_code_block

client = Anthropic()


SYSTEM_PROMPT = (
    "You are an expert creative coder who writes p5.js sketches. "
    f"Always produce a self-contained sketch that calls createCanvas({CANVAS_SIZE}, {CANVAS_SIZE}) "
    "in setup() and draws in global mode using setup()/draw(). The p5.js library is "
    "already loaded, so do NOT add HTML, script tags, or import statements. Do not read "
    "external files, fetch URLs, or load assets — draw everything with code. "
    "Keep your code concise — aim for quality over quantity. Use loops, helper functions, "
    "and parameterization to avoid repetitive code. The sketch must be complete and syntactically "
    "valid (all braces and parentheses closed). "
    "Respond with EXACTLY ONE ```javascript code block containing only the sketch and "
    "nothing else: no explanation, no prose before or after."
)


class CodeGenerator:
    def __init__(self, model: str) -> None:
        self.model = model

    def _call(self, messages: list[dict]) -> tuple[str, int]:
        """One model turn -> (raw_text, tokens_used)."""
        resp = client.messages.create(
            model=self.model,
            max_tokens=MAX_TOKENS,
            system=SYSTEM_PROMPT,
            messages=messages,
        )
        text = resp.content[0].text
        tokens = resp.usage.input_tokens + resp.usage.output_tokens
        return text, tokens

    def generate(self, prompt: str) -> tuple[str, int]:
        """First sketch (iteration 0) from the prompt alone."""
        messages = [
            {
                "role": "user",
                "content": (
                    f"Create a p5.js sketch that visually depicts: {prompt}\n\n"
                    "Aim for a clear, recognizable composition with appropriate colors."
                ),
            }
        ]
        text, tokens = self._call(messages)
        return parse_code_block(text), tokens

    def revise(
        self,
        prompt: str,
        last_code: str,
        feedback: str,
        render_data_url: str | None = None,
    ) -> tuple[str, int]:
        """Improved sketch given the previous code + the evaluator's critique."""
        instructions = (
            f"You are iterating on a p5.js sketch meant to depict: {prompt}\n\n"
            "Here is your previous sketch:\n"
            f"```javascript\n{last_code}\n```\n\n"
            f"A reviewer looked at the render and gave this feedback:\n{feedback}\n\n"
            "Rewrite the sketch to address the feedback and better match the prompt. "
            "Return the COMPLETE updated sketch as a single ```javascript code block."
        )

        # Attach the render so the model can SEE what it produced (stronger feedback).
        if render_data_url:
            header, b64 = render_data_url.split(",", 1)
            media_type = header.split(";")[0].removeprefix("data:") or "image/png"
            content = [
                {"type": "text", "text": instructions},
                {"type": "text", "text": "This is the current render of your sketch:"},
                {
                    "type": "image",
                    "source": {"type": "base64", "media_type": media_type, "data": b64},
                },
            ]
            messages = [{"role": "user", "content": content}]
        else:
            messages = [{"role": "user", "content": instructions}]

        text, tokens = self._call(messages)
        return parse_code_block(text), tokens
