"""End-to-end tests for the targeted revision routing in AgentLoop (Phase 4).

Extends the pattern from test_revise_from_best.py with fakes that expose
which revision path (targeted vs full-regen) was chosen.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.agent import loop as loop_module  # noqa: E402
from app.agent.loop import AgentLoop  # noqa: E402
from app.providers.evaluator import ElementVerdict, EvalResult  # noqa: E402
from app.providers.renderer import RenderResult  # noqa: E402

# Sample code with @element markers
STRUCTURED_CODE = """\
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

UNSTRUCTURED_CODE = """\
function setup() {
  createCanvas(512, 512);
}
function draw() {
  background(200);
  fill(255, 0, 0);
  ellipse(256, 256, 100, 100);
}"""


class FakeCodeGeneratorTracker:
    """Generates canned code and tracks which revision method is called."""

    def __init__(self, initial_code: str, revised_code: str) -> None:
        self._initial = initial_code
        self._revised = revised_code
        self.used_targeted = False
        self.used_full = False
        self.targeted_calls: list[dict] = []
        self.full_calls: list[dict] = []

    def generate(self, prompt: str) -> tuple[str, int]:
        return self._initial, 10

    def revise(self, prompt, last_code, feedback, *, feedback_history=None,
               user_message=None, has_target_image=False, render_image=None):
        self.used_full = True
        self.full_calls.append({"last_code": last_code})
        return self._revised, 10

    def revise_targeted(self, prompt, parsed, verdicts, *, feedback,
                        feedback_history=None, user_message=None,
                        has_target_image=False, render_image=None):
        self.used_targeted = True
        self.targeted_calls.append({"elements": [v.name for v in verdicts]})
        return self._revised, 10


class FakeRenderer:
    def render(self, code: str) -> RenderResult:
        return RenderResult(image_data_url=f"img:{hash(code)}")


class FakeStructuredEvaluator:
    """Returns EvalResult with element verdicts."""

    def __init__(
        self,
        error: float = 0.3,
        elements: list[ElementVerdict] | None = None,
        structural_issue: str | None = None,
    ) -> None:
        self._error = error
        self._elements = elements or []
        self._structural_issue = structural_issue

    def evaluate(self, prompt, image_data_url, target_image=None, *, element_names=None):
        return EvalResult(
            similarity=1.0 - self._error,
            error=self._error,
            feedback="Some feedback.",
            tokens=5,
            elements=self._elements,
            structural_issue=self._structural_issue,
        )


def _run_loop(
    cg: FakeCodeGeneratorTracker,
    evaluator,
    targeted_flag: bool,
    max_loops: int = 2,
) -> list:
    agent = AgentLoop(
        prompt="mountain lake scene",
        model="fake",
        mode="prompt_only",
        code_generator=cg,
        renderer=FakeRenderer(),
        evaluator=evaluator,
        max_loops=max_loops,
        error_threshold=0.05,
    )
    prev_targeted = loop_module.TARGETED_REVISION
    prev_with_image = loop_module.REVISE_WITH_IMAGE
    loop_module.TARGETED_REVISION = targeted_flag
    loop_module.REVISE_WITH_IMAGE = False
    try:
        events = list(agent.run())
    finally:
        loop_module.TARGETED_REVISION = prev_targeted
        loop_module.REVISE_WITH_IMAGE = prev_with_image
    return events


def test_targeted_revision_used_when_structured():
    """With TARGETED_REVISION=True and structured eval, targeted path is chosen."""
    cg = FakeCodeGeneratorTracker(STRUCTURED_CODE, STRUCTURED_CODE)
    evaluator = FakeStructuredEvaluator(
        error=0.3,
        elements=[
            ElementVerdict("sky", "ok"),
            ElementVerdict("mountains", "weak", fix="Add snow"),
            ElementVerdict("lake", "ok"),
        ],
    )
    _run_loop(cg, evaluator, targeted_flag=True)
    assert cg.used_targeted
    assert not cg.used_full


def test_full_regen_fallback_on_structural_issue():
    """When evaluator flags structural_issue, full-regen is used."""
    cg = FakeCodeGeneratorTracker(STRUCTURED_CODE, STRUCTURED_CODE)
    evaluator = FakeStructuredEvaluator(
        error=0.5,
        elements=[
            ElementVerdict("sky", "ok"),
            ElementVerdict("mountains", "weak", fix="Needs rethinking"),
        ],
        structural_issue="Z-ordering is fundamentally wrong",
    )
    _run_loop(cg, evaluator, targeted_flag=True)
    assert cg.used_full
    assert not cg.used_targeted


def test_full_regen_fallback_on_no_markers():
    """When code has no @element markers, full-regen is used."""
    cg = FakeCodeGeneratorTracker(UNSTRUCTURED_CODE, UNSTRUCTURED_CODE)
    evaluator = FakeStructuredEvaluator(
        error=0.3,
        elements=[
            ElementVerdict("circle", "weak", fix="Make it bigger"),
        ],
    )
    _run_loop(cg, evaluator, targeted_flag=True)
    assert cg.used_full
    assert not cg.used_targeted


def test_flag_off_always_uses_full_regen():
    """With TARGETED_REVISION=False, targeted path is never used."""
    cg = FakeCodeGeneratorTracker(STRUCTURED_CODE, STRUCTURED_CODE)
    evaluator = FakeStructuredEvaluator(
        error=0.3,
        elements=[
            ElementVerdict("sky", "ok"),
            ElementVerdict("mountains", "weak", fix="Add snow"),
            ElementVerdict("lake", "ok"),
        ],
    )
    _run_loop(cg, evaluator, targeted_flag=False)
    assert cg.used_full
    assert not cg.used_targeted


def test_full_regen_when_no_ok_elements():
    """When no element is marked ok, full-regen is used (nothing to preserve)."""
    cg = FakeCodeGeneratorTracker(STRUCTURED_CODE, STRUCTURED_CODE)
    evaluator = FakeStructuredEvaluator(
        error=0.5,
        elements=[
            ElementVerdict("sky", "weak", fix="Wrong color"),
            ElementVerdict("mountains", "weak", fix="Wrong shape"),
            ElementVerdict("lake", "missing", fix="Not visible"),
        ],
    )
    _run_loop(cg, evaluator, targeted_flag=True)
    assert cg.used_full
    assert not cg.used_targeted


def test_full_regen_when_no_verdicts():
    """When evaluator returns no element verdicts, full-regen is used."""
    cg = FakeCodeGeneratorTracker(STRUCTURED_CODE, STRUCTURED_CODE)
    evaluator = FakeStructuredEvaluator(error=0.3, elements=[])
    _run_loop(cg, evaluator, targeted_flag=True)
    assert cg.used_full
    assert not cg.used_targeted


def test_revise_event_message_reflects_strategy():
    """The REVISE event's message should indicate which strategy was used."""
    cg = FakeCodeGeneratorTracker(STRUCTURED_CODE, STRUCTURED_CODE)
    evaluator = FakeStructuredEvaluator(
        error=0.3,
        elements=[
            ElementVerdict("sky", "ok"),
            ElementVerdict("mountains", "weak", fix="Add snow"),
            ElementVerdict("lake", "ok"),
        ],
    )
    events = _run_loop(cg, evaluator, targeted_flag=True)
    revise_events = [e for e in events if e.stage == "REVISE"]
    assert len(revise_events) >= 1
    assert "targeted" in revise_events[0].payload.message.lower()


if __name__ == "__main__":
    test_targeted_revision_used_when_structured()
    test_full_regen_fallback_on_structural_issue()
    test_full_regen_fallback_on_no_markers()
    test_flag_off_always_uses_full_regen()
    test_full_regen_when_no_ok_elements()
    test_full_regen_when_no_verdicts()
    test_revise_event_message_reflects_strategy()
    print("OK: all targeted loop routing tests passed")
