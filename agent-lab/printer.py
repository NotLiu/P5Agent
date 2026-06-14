"""
printer.py  (PROVIDED — pretty console tracing so you can SEE the loop)

Use these helpers inside run_agent so each step of the agent is visible:
the prompt, the model's reply, the parsed code, the observation, and tokens.
This is the CLI version of the stage tracker / token meter in the web UI.
"""

from __future__ import annotations


def banner(text: str) -> None:
    line = "=" * 64
    print(f"\n{line}\n{text}\n{line}")


def attempt_header(attempt: int, max_attempts: int) -> None:
    print(f"\n----- attempt {attempt}/{max_attempts} " + "-" * 36)


def step(label: str, body: str = "") -> None:
    print(f"\n[{label}]")
    if body:
        print(body)


def tokens(total: int) -> None:
    print(f"\n  tokens so far: {total}")


def result(passed: bool, attempts: int) -> None:
    status = "SUCCESS" if passed else "STOPPED (max attempts)"
    banner(f"{status} after {attempts} attempt(s)")
