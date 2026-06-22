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

import logging
import re

from anthropic import Anthropic

from ..config import CANVAS_SIZE, MAX_TOKENS, MAX_TOKENS_OPENCODE, OPENCODE_GO_API_KEY, OPENCODE_GO_BASE_URL, is_opencode_go_model
from ..element_parser import ElementBlock, ParsedSketch, _ELEMENT_RE
from .evaluator import ElementVerdict
from ..util import first_text_block, parse_code_block

logger = logging.getLogger(__name__)

client = Anthropic()

# Second Anthropic-compatible client pointing at the Opencode Go endpoint.
_opencode_go_client: Anthropic | None = None


def _get_opencode_go_client() -> Anthropic:
    global _opencode_go_client
    if _opencode_go_client is None:
        _opencode_go_client = Anthropic(
            base_url=OPENCODE_GO_BASE_URL,
            api_key=OPENCODE_GO_API_KEY,
        )
    return _opencode_go_client


SYSTEM_PROMPT = (
    "You are an expert creative coder who writes p5.js sketches. "
    f"Always produce a self-contained sketch that calls createCanvas({CANVAS_SIZE}, {CANVAS_SIZE}) "
    "in setup() and draws in global mode using setup()/draw(). The p5.js library is "
    "already loaded, so do NOT add HTML, script tags, or import statements. Do not read "
    "external files, fetch URLs, or load assets — draw everything with code.\n\n"
    "COMPOSITION & FOCUS\n"
    "- Plan the scene as a SMALL set of clear subjects: one primary focal subject, a "
    "few supporting elements, and a simple background. Resist clutter — do NOT crowd "
    "the canvas with many competing objects. Fewer, well-rendered elements with a "
    "clear focal hierarchy read far better than a busy, noisy scene.\n\n"
    "DEPTH (avoid flat compositions)\n"
    "- The canvas is 2D, so SIMULATE 3D space with perspective cues: overlap (nearer "
    "objects occlude farther ones), relative scale (closer = larger), vertical "
    "placement (higher on the canvas = farther away), a horizon/ground plane, and "
    "atmospheric perspective (distant elements lighter, lower-contrast, more "
    "desaturated). Compose back-to-front: background → midground → foreground.\n\n"
    "LAYERING & OVERLAP (critical — get z-order right)\n"
    "- In p5 global mode, whatever is drawn LATER appears IN FRONT. Decide the "
    "front-to-back ordering of every element BEFORE writing draw code, then draw "
    "strictly from farthest to nearest so nearer objects correctly occlude farther "
    "ones.\n"
    "- Assign every element an explicit layer and integer z-index (lower z = farther "
    "back, drawn first). The PRIMARY subject must never be hidden behind background "
    "or midground elements.\n"
    "- Avoid UNINTENTIONAL overlaps: give elements distinct screen regions unless an "
    "overlap is deliberate. When subjects must overlap, make the nearer one clearly "
    "in front and the farther one partially occluded — never interpenetrating or "
    "ambiguously layered.\n\n"
    "STRUCTURE (for iterative revision)\n"
    "- Organize the drawing into ONE block per scene element, each introduced by a "
    "marker comment of the EXACT form:\n"
    "      // @element: <short-name> | layer: background|midground|foreground | z: <int>\n"
    "  Use concise, descriptive names (e.g. \"sky\", \"mountains\", \"lighthouse\", "
    "\"waves\"). Group all drawing for an element under its marker, and emit the "
    "blocks in ascending z order (farthest first). When REVISING, KEEP the same "
    "element markers so feedback stays aligned to elements — add, remove, reorder, "
    "or edit a single block (including changing its z) without disturbing the others.\n\n"
    "QUALITY\n"
    "- Keep code concise — loops, helper functions, parameterization over repetition. "
    "The sketch must be complete and syntactically valid (all braces and parentheses "
    "closed).\n\n"
    "Respond with EXACTLY ONE ```javascript code block containing only the sketch and "
    "nothing else: no explanation, no prose before or after."
)


# System prompt as a cacheable content block so repeated calls
# don't re-count these tokens (Anthropic prompt caching).
_SYSTEM_BLOCKS = [
    {
        "type": "text",
        "text": SYSTEM_PROMPT,
        "cache_control": {"type": "ephemeral"},
    }
]


# System prompt without cache_control for non-Anthropic providers.
_SYSTEM_BLOCKS_PLAIN = [{"type": "text", "text": SYSTEM_PROMPT}]


class CodeGenerator:
    def __init__(self, model: str, *, tier: str = "") -> None:
        self.model = model
        self._is_opencode = is_opencode_go_model(tier)
        self._client = _get_opencode_go_client() if self._is_opencode else client

    def _call(self, messages: list[dict]) -> tuple[str, int]:
        """One model turn -> (raw_text, tokens_used)."""
        resp = self._client.messages.create(
            model=self.model,
            max_tokens=MAX_TOKENS_OPENCODE if self._is_opencode else MAX_TOKENS,
            system=_SYSTEM_BLOCKS_PLAIN if self._is_opencode else _SYSTEM_BLOCKS,
            messages=messages,
        )
        text = first_text_block(resp.content)
        if text is None:
            raise ValueError(
                f"Model {self.model!r} returned no text content block "
                f"(stop_reason={resp.stop_reason!r})."
            )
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

    @staticmethod
    def _build_history_section(feedback_history: list[dict] | None) -> str:
        """Build a concise iteration-history section for the revision prompt.

        Caps at the last 4 entries to control token cost.  Returns an empty
        string when there is no meaningful history (None, empty, or single
        entry — since the latest feedback is already shown separately).
        """
        if not feedback_history or len(feedback_history) <= 1:
            return ""

        recent = feedback_history[-4:]

        # Error-score trend line
        trend_parts = [f"Iteration {h['iteration']}: error={h['error']:.2f}" for h in recent]
        trend_line = ", ".join(trend_parts)

        # Detect trajectory
        errors = [h["error"] for h in recent]
        if len(errors) >= 2:
            diffs = [errors[j] - errors[j - 1] for j in range(1, len(errors))]
            if all(d <= 0 for d in diffs):
                trajectory = "improving"
            elif all(d >= 0 for d in diffs):
                trajectory = "getting worse"
            else:
                trajectory = "oscillating"
        else:
            trajectory = "unknown"

        # Summaries of prior feedback (exclude the very last — it's shown separately)
        prior = recent[:-1]
        summaries = "\n".join(
            f"- Iteration {h['iteration']} (error={h['error']:.2f}): {h['feedback'][:200]}"
            for h in prior
        )

        return (
            f"--- Iteration History (trend: {trajectory}) ---\n"
            f"Error scores: {trend_line}\n\n"
            f"Prior feedback summaries:\n{summaries}\n"
            "--- End History ---\n\n"
            "IMPORTANT: Do NOT revert changes that previously improved the score. "
            "Build on improvements from prior iterations. Focus on addressing the "
            "newest critique while preserving prior gains.\n\n"
        )

    @staticmethod
    def _image_block(data_url: str) -> dict:
        """Build an Anthropic image content block from a data URL.

        Works for both the native Anthropic client and the Opencode Go client
        (both are Anthropic-SDK-compatible), mirroring the evaluator's blocks.
        """
        header, b64 = data_url.split(",", 1)
        media = header.split(";")[0].removeprefix("data:") or "image/png"
        return {
            "type": "image",
            "source": {"type": "base64", "media_type": media, "data": b64},
        }

    def revise(
        self,
        prompt: str,
        last_code: str,
        feedback: str,
        *,
        feedback_history: list[dict] | None = None,
        user_message: str | None = None,
        has_target_image: bool = False,
        render_image: str | None = None,
    ) -> tuple[str, int]:
        """Improved sketch given the previous code + the evaluator's text critique.

        When *feedback_history* is provided the prompt includes an error-score
        trend and the last few critiques so the model can converge instead of
        oscillating.

        When *user_message* is provided (from conversational revision), it is
        prepended to the revision instructions so the model addresses the user's
        request alongside the evaluator feedback.

        When *has_target_image* is True the prompt includes additional guidance
        instructing the model to match the composition and shapes of the target.

        When *render_image* (a data URL) is supplied it is attached as an image
        content block so the actor can SEE its previous render instead of
        revising from text feedback alone. This is gated by config.REVISE_WITH_IMAGE
        at the call site (the loop) because it costs ~1,590 extra tokens per
        revision (a 512×512 image is one vision tile).
        """
        history_section = self._build_history_section(feedback_history)

        user_direction = ""
        if user_message:
            user_direction = (
                "The user has provided additional direction:\n"
                f"{user_message}\n\n"
                "Address the user's request while also considering the evaluator feedback.\n\n"
            )

        target_image_guidance = ""
        if has_target_image:
            target_image_guidance = (
                "IMPORTANT: You are working toward matching a target reference image. "
                "Pay special attention to:\n"
                "- Overall COMPOSITION: position and arrangement of elements on the canvas\n"
                "- KEY SHAPES: replicate the major geometric forms, their sizes, and proportions\n"
                "- SPATIAL RELATIONSHIPS: how objects relate to each other "
                "(overlapping, adjacent, centered, etc.)\n"
                "- LAYERING: correct foreground/background ordering\n"
                "The evaluator's feedback compares your sketch against this target — "
                "prioritize structural accuracy.\n\n"
            )

        render_image_note = (
            "The attached image is the most recent render of your previous sketch. "
            "Use it together with the feedback to see exactly what is wrong.\n\n"
            if render_image
            else ""
        )

        instructions = (
            f"You are iterating on a p5.js sketch meant to depict: {prompt}\n\n"
            f"{target_image_guidance}"
            f"{user_direction}"
            f"{history_section}"
            "Here is your previous sketch:\n"
            f"```javascript\n{last_code}\n```\n\n"
            f"{render_image_note}"
            f"A reviewer looked at the render and gave this feedback:\n{feedback}\n\n"
            "Rewrite the sketch to address the feedback and better match the prompt. "
            "Return the COMPLETE updated sketch as a single ```javascript code block."
        )

        content: str | list[dict]
        if render_image:
            content = [{"type": "text", "text": instructions}, self._image_block(render_image)]
        else:
            content = instructions

        messages = [{"role": "user", "content": content}]
        text, tokens = self._call(messages)
        return parse_code_block(text), tokens

    # ------------------------------------------------------------------
    # Targeted revision (Phase 3) — only rewrite flagged elements
    # ------------------------------------------------------------------

    def revise_targeted(
        self,
        prompt: str,
        parsed: ParsedSketch,
        verdicts: list[ElementVerdict],
        *,
        feedback: str,
        feedback_history: list[dict] | None = None,
        user_message: str | None = None,
        has_target_image: bool = False,
        render_image: str | None = None,
    ) -> tuple[str, int]:
        """Targeted revision: only rewrite elements that need work.

        Elements marked ``ok`` by the evaluator are preserved verbatim.
        Elements marked ``weak`` are sent to the LLM for revision.
        Elements marked ``missing`` are sent to the LLM for generation.

        Returns ``(reassembled_code, tokens_used)``.  Falls back to a full
        rewrite (same as :meth:`revise`) if the model's response cannot be
        parsed into labeled element blocks.
        """
        verdict_map = {v.name: v for v in verdicts}
        _weak = ElementVerdict(name="", status="weak")

        existing_names = {e.name for e in parsed.elements}
        ok_elements = [
            e for e in parsed.elements
            if verdict_map.get(e.name, _weak).status == "ok"
        ]
        fix_elements = [
            e for e in parsed.elements
            if verdict_map.get(e.name, _weak).status in ("weak", "missing")
        ]
        missing_names = [
            v.name for v in verdicts
            if v.status == "missing" and v.name not in existing_names
        ]

        ok_summary = ", ".join(f"{e.name} (z:{e.z})" for e in ok_elements) or "none"

        history_section = self._build_history_section(feedback_history)

        user_direction = ""
        if user_message:
            user_direction = (
                "The user has provided additional direction:\n"
                f"{user_message}\n\n"
                "Address the user's request while also considering the evaluator feedback.\n\n"
            )

        target_image_guidance = ""
        if has_target_image:
            target_image_guidance = (
                "IMPORTANT: You are working toward matching a target reference image. "
                "Pay special attention to composition, key shapes, spatial relationships, "
                "and layering. Prioritize structural accuracy.\n\n"
            )

        render_image_note = (
            "The attached image is the most recent render of your previous sketch. "
            "Use it together with the feedback to see exactly what is wrong.\n\n"
            if render_image
            else ""
        )

        instructions = (
            f"You are iterating on a p5.js sketch meant to depict: {prompt}\n\n"
            f"{target_image_guidance}"
            f"{user_direction}"
            f"{history_section}"
            "TARGETED REVISION: edit ONLY the elements listed below. "
            f"These elements are CORRECT and must NOT be changed: [{ok_summary}].\n\n"
        )

        for el in fix_elements:
            v = verdict_map.get(el.name, _weak)
            instructions += (
                f"--- Element: {el.name} (layer: {el.layer}, z: {el.z})"
                f" — status: {v.status} ---\n"
                f"Current code:\n```javascript\n"
                + "\n".join(el.lines)
                + "\n```\n"
                f"Fix: {v.fix or feedback}\n\n"
            )

        for name in missing_names:
            v = verdict_map[name]
            instructions += (
                f"--- NEW Element: {name} — MISSING, needs to be added ---\n"
                f"Fix: {v.fix or 'Add this element to the scene.'}\n\n"
            )

        instructions += (
            f"{render_image_note}"
            f"Overall evaluator feedback:\n{feedback}\n\n"
            "For EACH element above, return a revised (or new) block as a SEPARATE "
            "fenced code block labeled with the element name:\n\n"
            "```element:sky\n// @element: sky | layer: background | z: 0\n...\n```\n\n"
            "Return ONLY the revised/new element blocks. Do NOT return unchanged elements. "
            "Each block must include the full @element marker comment as its first line."
        )

        content: str | list[dict]
        if render_image:
            content = [{"type": "text", "text": instructions}, self._image_block(render_image)]
        else:
            content = instructions

        messages = [{"role": "user", "content": content}]
        text, tokens = self._call(messages)

        revised_blocks = _parse_targeted_response(text)

        if not revised_blocks:
            logger.warning(
                "revise_targeted: model did not return labeled blocks; "
                "falling back to full-rewrite parse."
            )
            return parse_code_block(text), tokens

        additions: list[ElementBlock] = []
        for name in missing_names:
            if name in revised_blocks:
                new_block = _block_from_lines(name, revised_blocks.pop(name))
                additions.append(new_block)

        code = parsed.reassemble(
            replacements=revised_blocks,
            additions=additions,
        )
        return code, tokens


# ── Helpers for targeted revision ──────────────────────────────────────

_ELEMENT_BLOCK_RE = re.compile(
    r"```element:([\w][\w-]*)\s*\n(.*?)```",
    re.DOTALL,
)


def _parse_targeted_response(text: str) -> dict[str, list[str]]:
    """Parse labeled element blocks from the model's response.

    Returns ``{element_name: [lines]}``.
    """
    blocks: dict[str, list[str]] = {}
    for m in _ELEMENT_BLOCK_RE.finditer(text):
        name = m.group(1).strip()
        code = m.group(2).strip()
        blocks[name] = code.split("\n")
    return blocks


def _block_from_lines(name: str, lines: list[str]) -> ElementBlock:
    """Build an ElementBlock from raw lines, inferring layer/z from the marker."""
    layer = "foreground"
    z = 99
    for line in lines:
        m = _ELEMENT_RE.search(line)
        if m:
            layer = m.group("layer")
            z = int(m.group("z"))
            break
    return ElementBlock(name=name, layer=layer, z=z, lines=lines, start_line=-1)
