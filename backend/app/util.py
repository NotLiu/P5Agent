"""
util.py  (PROVIDED)

Small helpers shared across the agent. `parse_code_block` is the same idea you
implemented in the CLI lab's extract_code — provided here so you can focus on the
prompts and the loop.
"""

from __future__ import annotations

import re


def parse_code_block(text: str) -> str:
    """Extract code from the first fenced block; fall back to the raw text."""
    match = re.search(r"```(?:[a-zA-Z]+)?\n(.*?)```", text, re.DOTALL)
    if match:
        return match.group(1).strip()
    return text.strip()
