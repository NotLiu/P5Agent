"""
util.py  (PROVIDED)

Small helpers shared across the agent. `parse_code_block` is the same idea you
implemented in the CLI lab's extract_code — provided here so you can focus on the
prompts and the loop.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

from anthropic.types import ContentBlock


def first_text_block(content: Iterable[ContentBlock]) -> str | None:
    """Return the text of the first ``text`` block in a response, or None.

    Anthropic-compatible responses can contain non-text blocks (a leading
    ``thinking`` block on some Opencode Go models, or only a ``tool_use`` block
    when tool use is forced). Callers use this instead of an unguarded
    ``next(...)`` so a missing text block yields None rather than raising
    ``StopIteration``.
    """
    for block in content:
        if block.type == "text":
            return block.text
    return None


def parse_code_block(text: str) -> str:
    """Extract code from the first fenced block; fall back to the raw text."""
    # Try standard fenced block: ```lang\n...\n```
    match = re.search(r"```(?:[a-zA-Z]*)\s*\n(.*?)```", text, re.DOTALL)
    if match:
        return match.group(1).strip()
    # Try without newline after lang (compact form)
    match = re.search(r"```(?:[a-zA-Z]*)\s*(.*?)```", text, re.DOTALL)
    if match:
        return match.group(1).strip()
    # Fallback: strip any leading/trailing ``` fences manually
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```[a-zA-Z]*\s*\n?", "", stripped)
    if stripped.endswith("```"):
        stripped = stripped[:-3]
    return stripped.strip()
