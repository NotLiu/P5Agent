"""Deterministic test for the B12 REVISE_FROM_BEST revise-seeding logic.

No network: the code generator / renderer / evaluator are scripted fakes so we
can force the LATEST iteration to REGRESS (error worse than the best-so-far) and
assert which code/feedback/image seeds the next ``revise(...)`` call.

  - flag OFF  -> revision seeds from the LATEST (regressed) iteration (unchanged)
  - flag ON   -> revision seeds from the BEST-so-far iteration (hill climbing),
                 paired with THAT iteration's feedback and render image.

Runnable directly (``python tests/test_revise_from_best.py`` from backend/) or
under pytest.
"""

from __future__ import annotations

import sys
from pathlib import Path

# Allow running as a plain script / under pytest without installing the package.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.agent import loop as loop_module  # noqa: E402
from app.agent.loop import AgentLoop  # noqa: E402
from app.providers.evaluator import EvalResult  # noqa: E402
from app.providers.renderer import RenderResult  # noqa: E402


class FakeCodeGenerator:
    """Returns canned code per call and records every ``revise`` invocation."""

    def __init__(self, codes: list[str]) -> None:
        self._codes = list(codes)
        self._i = 0
        self.revise_calls: list[dict] = []

    def _next(self) -> str:
        code = self._codes[min(self._i, len(self._codes) - 1)]
        self._i += 1
        return code

    def generate(self, prompt: str) -> tuple[str, int]:
        return self._next(), 10

    def revise(self, prompt, last_code, feedback, *, feedback_history=None,
               user_message=None, has_target_image=False, render_image=None):
        self.revise_calls.append({
            "last_code": last_code,
            "feedback": feedback,
            "render_image": render_image,
        })
        return self._next(), 10


class FakeRenderer:
    """Maps each code string to a distinct data URL so we can trace images."""

    def render(self, code: str) -> RenderResult:
        return RenderResult(image_data_url=f"img:{code}")


class FakeEvaluator:
    """Returns a scripted error/feedback per (image) so we can force a regression."""

    def __init__(self, by_image: dict[str, tuple[float, str]]) -> None:
        self._by_image = by_image

    def evaluate(self, prompt, image_data_url, target_image=None, *, element_names=None) -> EvalResult:
        err, fb = self._by_image[image_data_url]
        return EvalResult(similarity=1.0 - err, error=err, feedback=fb, tokens=5)


def _run(flag: bool) -> FakeCodeGenerator:
    # iter1 renders v0 (error 0.30 = best), iter2 renders v1 (error 0.80 =
    # regression). max_loops=3 with a high threshold so neither iteration
    # converges -> the iter2 revise is the one under test.
    cg = FakeCodeGenerator(codes=["v0", "v1", "v2"])
    evalr = FakeEvaluator({
        "img:v0": (0.30, "feedback-for-v0"),
        "img:v1": (0.80, "feedback-for-v1"),
        "img:v2": (0.10, "feedback-for-v2"),
    })
    agent = AgentLoop(
        prompt="a red circle", model="fake", mode="prompt_only",
        code_generator=cg, renderer=FakeRenderer(), evaluator=evalr,
        max_loops=3, error_threshold=0.05,
    )
    prev_from_best = loop_module.REVISE_FROM_BEST
    prev_with_image = loop_module.REVISE_WITH_IMAGE
    loop_module.REVISE_FROM_BEST = flag
    loop_module.REVISE_WITH_IMAGE = True
    try:
        list(agent.run())  # drain the generator
    finally:
        loop_module.REVISE_FROM_BEST = prev_from_best
        loop_module.REVISE_WITH_IMAGE = prev_with_image
    return cg


def test_flag_off_seeds_from_latest_even_when_regressed() -> None:
    cg = _run(flag=False)
    # Two revises: after iter1 (best) and after iter2 (regressed).
    assert len(cg.revise_calls) == 2
    second = cg.revise_calls[1]
    # OFF: revise from the LATEST (regressed) iteration.
    assert second["last_code"] == "v1"
    assert second["feedback"] == "feedback-for-v1"
    assert second["render_image"] == "img:v1"


def test_flag_on_seeds_from_best_when_latest_regressed() -> None:
    cg = _run(flag=True)
    assert len(cg.revise_calls) == 2
    first = cg.revise_calls[0]
    second = cg.revise_calls[1]
    # iter1 IS the best so far -> unchanged (seeds from latest == best).
    assert first["last_code"] == "v0"
    # iter2 regressed -> seed from BEST (v0), paired with v0's feedback + image.
    assert second["last_code"] == "v0"
    assert second["feedback"] == "feedback-for-v0"
    assert second["render_image"] == "img:v0"


if __name__ == "__main__":
    test_flag_off_seeds_from_latest_even_when_regressed()
    test_flag_on_seeds_from_best_when_latest_regressed()
    print("OK: REVISE_FROM_BEST off-seeds-latest, on-seeds-best (both verified)")
