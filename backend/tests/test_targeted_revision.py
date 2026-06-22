"""Unit tests for CodeGenerator.revise_targeted() (Phase 3).

Uses a FakeTargetedCodeGenerator that overrides _call to return canned
responses, avoiding any real LLM calls.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.element_parser import parse_sketch  # noqa: E402
from app.providers.code_generator import (  # noqa: E402
    CodeGenerator,
    _parse_targeted_response,
)
from app.providers.evaluator import ElementVerdict  # noqa: E402

SAMPLE_CODE = """\
function setup() {
  createCanvas(512, 512);
}

function draw() {
  // @element: sky | layer: background | z: 0
  background(135, 206, 235);

  // @element: mountains | layer: midground | z: 1
  fill(100, 100, 100);
  triangle(0, 300, 256, 100, 512, 300);

  // @element: lake | layer: foreground | z: 2
  fill(30, 100, 200);
  rect(0, 350, 512, 162);
}"""


class FakeTargetedCodeGenerator(CodeGenerator):
    """Overrides _call to return a canned response."""

    def __init__(self, response: str) -> None:
        self._response = response
        # Bypass real client init
        self.model = "fake"
        self._is_opencode = False
        self._client = None  # type: ignore[assignment]

    def _call(self, messages: list[dict]) -> tuple[str, int]:
        return self._response, 100


def test_targeted_revise_splices_correctly():
    parsed = parse_sketch(SAMPLE_CODE)
    verdicts = [
        ElementVerdict("sky", "ok"),
        ElementVerdict("mountains", "weak", fix="Add snow on peaks"),
        ElementVerdict("lake", "ok"),
    ]
    response = (
        "```element:mountains\n"
        "  // @element: mountains | layer: midground | z: 1\n"
        "  fill(100, 100, 100);\n"
        "  triangle(0, 300, 256, 100, 512, 300);\n"
        "  // snow\n"
        "  fill(255);\n"
        "  triangle(200, 120, 256, 100, 312, 120);\n"
        "```"
    )
    cg = FakeTargetedCodeGenerator(response)
    result, tokens = cg.revise_targeted(
        "mountain lake scene", parsed, verdicts, feedback="Add snow"
    )
    assert tokens == 100
    # sky preserved verbatim
    assert "background(135, 206, 235)" in result
    # new snow code added in mountains
    assert "fill(255)" in result
    assert "triangle(200, 120, 256, 100, 312, 120)" in result
    # lake preserved verbatim
    assert "rect(0, 350, 512, 162)" in result


def test_targeted_fallback_on_unparseable_response():
    """When model returns a single unlabeled block, fallback to full-rewrite parse."""
    parsed = parse_sketch(SAMPLE_CODE)
    verdicts = [
        ElementVerdict("sky", "ok"),
        ElementVerdict("mountains", "weak", fix="Change color"),
        ElementVerdict("lake", "ok"),
    ]
    # Model returns a standard ```javascript block (no element label)
    full_rewrite = (
        "```javascript\n"
        "function setup() {\n"
        "  createCanvas(512, 512);\n"
        "}\n"
        "function draw() {\n"
        "  background(0);\n"
        "}\n"
        "```"
    )
    cg = FakeTargetedCodeGenerator(full_rewrite)
    result, tokens = cg.revise_targeted(
        "mountain lake scene", parsed, verdicts, feedback="Fix it"
    )
    # Falls back to parse_code_block which extracts the full rewrite
    assert "background(0)" in result
    assert tokens == 100


def test_targeted_handles_missing_element():
    """When verdict says 'missing' and model returns a new block, it's inserted."""
    parsed = parse_sketch(SAMPLE_CODE)
    verdicts = [
        ElementVerdict("sky", "ok"),
        ElementVerdict("mountains", "ok"),
        ElementVerdict("lake", "ok"),
        ElementVerdict("boat", "missing", fix="Add a small boat on the lake"),
    ]
    response = (
        "```element:boat\n"
        "  // @element: boat | layer: foreground | z: 3\n"
        "  fill(139, 69, 19);\n"
        "  rect(230, 360, 50, 15);\n"
        "```"
    )
    cg = FakeTargetedCodeGenerator(response)
    result, tokens = cg.revise_targeted(
        "mountain lake scene with boat", parsed, verdicts, feedback="Add boat"
    )
    assert "boat" in result
    assert "rect(230, 360, 50, 15)" in result
    # Original elements still present
    assert "background(135, 206, 235)" in result
    assert "triangle(0, 300, 256, 100, 512, 300)" in result
    assert "rect(0, 350, 512, 162)" in result
    # boat (z=3) should come after lake (z=2) in output
    assert result.index("lake") < result.index("boat")


def test_parse_targeted_response_multiple_blocks():
    text = (
        "Here are the revised elements:\n\n"
        "```element:sky\n"
        "  // @element: sky | layer: background | z: 0\n"
        "  background(0, 0, 30);\n"
        "```\n\n"
        "```element:stars\n"
        "  // @element: stars | layer: background | z: -1\n"
        "  for (let i = 0; i < 50; i++) { point(random(512), random(256)); }\n"
        "```"
    )
    blocks = _parse_targeted_response(text)
    assert "sky" in blocks
    assert "stars" in blocks
    assert any("background(0, 0, 30)" in line for line in blocks["sky"])
    assert any("point(random(512)" in line for line in blocks["stars"])


def test_parse_targeted_response_empty():
    assert _parse_targeted_response("No code blocks here.") == {}


def test_targeted_preserves_postamble():
    """The closing brace of draw() should be preserved after targeted revision."""
    parsed = parse_sketch(SAMPLE_CODE)
    verdicts = [
        ElementVerdict("sky", "weak", fix="Make it darker"),
        ElementVerdict("mountains", "ok"),
        ElementVerdict("lake", "ok"),
    ]
    response = (
        "```element:sky\n"
        "  // @element: sky | layer: background | z: 0\n"
        "  background(50, 50, 100);\n"
        "```"
    )
    cg = FakeTargetedCodeGenerator(response)
    result, tokens = cg.revise_targeted(
        "mountain lake scene", parsed, verdicts, feedback="Darken sky"
    )
    # The draw() closing brace should still be there
    assert result.rstrip().endswith("}")
    # New sky color present
    assert "background(50, 50, 100)" in result


if __name__ == "__main__":
    test_targeted_revise_splices_correctly()
    test_targeted_fallback_on_unparseable_response()
    test_targeted_handles_missing_element()
    test_parse_targeted_response_multiple_blocks()
    test_parse_targeted_response_empty()
    test_targeted_preserves_postamble()
    print("OK: all targeted revision tests passed")
