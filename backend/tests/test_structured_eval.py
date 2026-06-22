"""Unit tests for structured evaluator output (Phase 1).

Tests the extended _parse_eval and _parse_element_verdicts logic without
hitting the Anthropic API.
"""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.providers.evaluator import (  # noqa: E402
    ElementVerdict,
    Evaluator,
    _parse_element_verdicts,
)


def _make_tool_use_block(data: dict) -> SimpleNamespace:
    """Create a minimal object that looks like an Anthropic tool_use block."""
    return SimpleNamespace(type="tool_use", name="report_evaluation", input=data)


def _make_text_block(text: str) -> SimpleNamespace:
    return SimpleNamespace(type="text", text=text)


def _make_response(blocks: list, stop_reason: str = "tool_use") -> SimpleNamespace:
    return SimpleNamespace(
        content=blocks,
        stop_reason=stop_reason,
        usage=SimpleNamespace(input_tokens=100, output_tokens=50),
    )


def test_parse_eval_with_elements():
    data = {
        "score": 0.65,
        "feedback": "Mountains need more detail.",
        "elements": [
            {"name": "sky", "status": "ok"},
            {"name": "mountains", "status": "weak", "fix": "Add atmospheric haze"},
            {"name": "ocean", "status": "missing", "fix": "Add ocean in foreground"},
        ],
        "structural_issue": None,
    }
    resp = _make_response([_make_tool_use_block(data)])
    score, feedback, elements, structural_issue = Evaluator._parse_eval(resp)

    assert score == 0.65
    assert "Mountains" in feedback
    assert len(elements) == 3
    assert elements[0] == ElementVerdict(name="sky", status="ok", fix=None)
    assert elements[1].status == "weak"
    assert elements[1].fix == "Add atmospheric haze"
    assert elements[2].status == "missing"
    assert structural_issue is None


def test_parse_eval_with_structural_issue():
    data = {
        "score": 0.3,
        "feedback": "Composition is wrong.",
        "elements": [
            {"name": "sky", "status": "weak", "fix": "Needs rethinking"},
        ],
        "structural_issue": "Z-ordering is fundamentally inverted",
    }
    resp = _make_response([_make_tool_use_block(data)])
    score, feedback, elements, structural_issue = Evaluator._parse_eval(resp)

    assert score == 0.3
    assert len(elements) == 1
    assert structural_issue == "Z-ordering is fundamentally inverted"


def test_parse_eval_no_elements_field():
    """Gracefully handle old-style responses without elements."""
    data = {"score": 0.7, "feedback": "Looks good overall."}
    resp = _make_response([_make_tool_use_block(data)])
    score, feedback, elements, structural_issue = Evaluator._parse_eval(resp)

    assert score == 0.7
    assert elements == []
    assert structural_issue is None


def test_parse_eval_malformed_elements():
    """Malformed element entries are skipped without crashing."""
    data = {
        "score": 0.5,
        "feedback": "Mixed results.",
        "elements": [
            {"name": "sky", "status": "ok"},
            {"status": "weak"},  # missing name
            {"name": "lake", "status": "invalid_status"},  # bad status
            "not_a_dict",  # completely wrong type
            {"name": "tree", "status": "ok"},
        ],
    }
    resp = _make_response([_make_tool_use_block(data)])
    score, feedback, elements, structural_issue = Evaluator._parse_eval(resp)

    assert len(elements) == 2
    assert elements[0].name == "sky"
    assert elements[1].name == "tree"


def test_parse_element_verdicts_none_data():
    assert _parse_element_verdicts(None) == []


def test_parse_element_verdicts_no_elements_key():
    assert _parse_element_verdicts({"score": 0.5}) == []


def test_parse_element_verdicts_elements_not_list():
    assert _parse_element_verdicts({"elements": "not_a_list"}) == []


def test_parse_eval_fallback_still_returns_tuple_of_four():
    """When score can't be parsed, we should still get (score, feedback, elements, structural)."""
    resp = _make_response([_make_text_block("Some random text with no JSON")])
    result = Evaluator._parse_eval(resp)
    assert len(result) == 4
    score, feedback, elements, structural_issue = result
    assert score == 0.5  # fallback score
    assert elements == []
    assert structural_issue is None


if __name__ == "__main__":
    test_parse_eval_with_elements()
    test_parse_eval_with_structural_issue()
    test_parse_eval_no_elements_field()
    test_parse_eval_malformed_elements()
    test_parse_element_verdicts_none_data()
    test_parse_element_verdicts_no_elements_key()
    test_parse_element_verdicts_elements_not_list()
    test_parse_eval_fallback_still_returns_tuple_of_four()
    print("OK: all structured eval tests passed")
