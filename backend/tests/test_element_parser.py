"""Unit tests for the @element code parser (Phase 2)."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.element_parser import ElementBlock, parse_sketch  # noqa: E402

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


def test_parse_element_count():
    parsed = parse_sketch(SAMPLE_CODE)
    assert len(parsed.elements) == 3
    assert parsed.element_names() == ["sky", "mountains", "lake"]


def test_parse_preamble():
    parsed = parse_sketch(SAMPLE_CODE)
    joined = "\n".join(parsed.preamble)
    assert "function setup()" in joined
    assert "function draw()" in joined
    # The preamble should NOT contain any element markers
    assert "@element" not in joined


def test_parse_element_metadata():
    parsed = parse_sketch(SAMPLE_CODE)
    sky = parsed.elements[0]
    assert sky.name == "sky"
    assert sky.layer == "background"
    assert sky.z == 0

    mountains = parsed.elements[1]
    assert mountains.name == "mountains"
    assert mountains.layer == "midground"
    assert mountains.z == 1

    lake = parsed.elements[2]
    assert lake.name == "lake"
    assert lake.layer == "foreground"
    assert lake.z == 2


def test_parse_postamble():
    parsed = parse_sketch(SAMPLE_CODE)
    # The closing } of draw() should be in the postamble
    assert any("}" in line for line in parsed.postamble)


def test_round_trip():
    """Parse then reassemble with no changes should produce identical code."""
    parsed = parse_sketch(SAMPLE_CODE)
    result = parsed.reassemble()
    assert result == SAMPLE_CODE


def test_replacement():
    parsed = parse_sketch(SAMPLE_CODE)
    new_sky = [
        "  // @element: sky | layer: background | z: 0",
        "  background(255, 165, 0);",
        "",
    ]
    result = parsed.reassemble(replacements={"sky": new_sky})
    assert "background(255, 165, 0)" in result
    assert "background(135, 206, 235)" not in result
    # Other elements untouched
    assert "triangle(0, 300, 256, 100, 512, 300)" in result
    assert "rect(0, 350, 512, 162)" in result


def test_addition():
    parsed = parse_sketch(SAMPLE_CODE)
    new_el = ElementBlock(
        name="boat",
        layer="foreground",
        z=3,
        lines=[
            "  // @element: boat | layer: foreground | z: 3",
            "  fill(139, 69, 19);",
            "  rect(200, 340, 60, 20);",
            "",
        ],
        start_line=-1,
    )
    result = parsed.reassemble(additions=[new_el])
    assert "boat" in result
    # boat (z=3) should appear after lake (z=2)
    assert result.index("lake") < result.index("boat")


def test_removal():
    parsed = parse_sketch(SAMPLE_CODE)
    result = parsed.reassemble(removals={"mountains"})
    assert "mountains" not in result
    assert "sky" in result
    assert "lake" in result


def test_no_markers_returns_empty_elements():
    code = "function setup() { createCanvas(512,512); }"
    parsed = parse_sketch(code)
    assert len(parsed.elements) == 0
    assert "\n".join(parsed.preamble) == code


def test_replacement_and_addition_combined():
    parsed = parse_sketch(SAMPLE_CODE)
    new_sky = [
        "  // @element: sky | layer: background | z: 0",
        "  background(0, 0, 30);",
        "",
    ]
    new_el = ElementBlock(
        name="stars",
        layer="background",
        z=-1,
        lines=[
            "  // @element: stars | layer: background | z: -1",
            "  for (let i = 0; i < 50; i++) { point(random(512), random(256)); }",
            "",
        ],
        start_line=-1,
    )
    result = parsed.reassemble(replacements={"sky": new_sky}, additions=[new_el])
    # stars (z=-1) should appear before sky (z=0)
    assert result.index("stars") < result.index("sky")
    assert "background(0, 0, 30)" in result


def test_replacement_and_removal_combined():
    parsed = parse_sketch(SAMPLE_CODE)
    new_sky = [
        "  // @element: sky | layer: background | z: 0",
        "  background(0);",
        "",
    ]
    result = parsed.reassemble(replacements={"sky": new_sky}, removals={"lake"})
    assert "background(0)" in result
    assert "lake" not in result
    assert "mountains" in result


def test_element_lines_include_marker():
    """Each element's lines list starts with the marker comment."""
    parsed = parse_sketch(SAMPLE_CODE)
    for el in parsed.elements:
        assert any("@element" in line for line in el.lines)


def test_negative_z_ordering():
    code = """\
function draw() {
  // @element: far | layer: background | z: -5
  background(0);

  // @element: near | layer: foreground | z: 10
  fill(255);
  rect(0, 0, 100, 100);
}"""
    parsed = parse_sketch(code)
    assert parsed.elements[0].name == "far"
    assert parsed.elements[1].name == "near"
    result = parsed.reassemble()
    assert result == code


if __name__ == "__main__":
    test_parse_element_count()
    test_parse_preamble()
    test_parse_element_metadata()
    test_parse_postamble()
    test_round_trip()
    test_replacement()
    test_addition()
    test_removal()
    test_no_markers_returns_empty_elements()
    test_replacement_and_addition_combined()
    test_replacement_and_removal_combined()
    test_element_lines_include_marker()
    test_negative_z_ordering()
    print("OK: all element_parser tests passed")
