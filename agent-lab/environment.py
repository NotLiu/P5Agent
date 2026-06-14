"""
environment.py  (PROVIDED — you do not need to edit this)

The "world" the agent acts on. It takes a string of Python code the model wrote,
executes it, runs the task's checks, and returns an Observation describing what
happened. That Observation is the feedback signal your agent loop will send back
to the model on the next attempt.

In P5Agent (Phase 2) this whole file is replaced by:
    Renderer (run the p5.js sketch, screenshot the canvas)
  + Comparator (CLIP similarity vs the target image -> error)
The *shape* is identical: action in, observation out.

NOTE: this uses exec() to run model-generated code. That's fine for a local
learning sandbox, but never do this with untrusted input in production.
"""

from __future__ import annotations

from dataclasses import dataclass

from tasks import Task


@dataclass
class Observation:
    """The result of running the model's code in the environment."""

    passed: bool
    feedback: str  # human-readable; this is what you feed back to the model

    def __str__(self) -> str:
        status = "PASS" if self.passed else "FAIL"
        return f"[{status}] {self.feedback}"


def run(code: str, task: Task) -> Observation:
    """Execute `code` and evaluate it against `task`. Never raises."""
    namespace: dict = {}

    # 1) Try to execute the code at all (syntax / import / runtime errors here).
    try:
        exec(code, namespace)
    except Exception as exc:  # noqa: BLE001 - we want to capture everything as feedback
        return Observation(
            passed=False,
            feedback=f"The code raised an error while being executed: "
            f"{type(exc).__name__}: {exc}",
        )

    # 2) Run the task-specific checks against whatever the code defined.
    try:
        passed, feedback = task.check(namespace)
    except Exception as exc:  # noqa: BLE001
        return Observation(
            passed=False,
            feedback=f"While checking your code, it raised: "
            f"{type(exc).__name__}: {exc}",
        )

    return Observation(passed=passed, feedback=feedback)
