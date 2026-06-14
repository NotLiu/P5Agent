"""
tasks.py  (PROVIDED — you do not need to edit this, but feel free to add tasks)

Each Task is a goal for the agent: a natural-language `spec` you give the model,
plus a `check` that inspects the executed code's namespace and returns
(passed, feedback). The `feedback` string is deliberately specific — that's the
signal that lets the model self-correct on the next attempt.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Tuple

CheckResult = Tuple[bool, str]


@dataclass
class Task:
    name: str
    spec: str  # the natural-language description shown to the model
    check: Callable[[dict], CheckResult]


def _check_fizzbuzz(ns: dict) -> CheckResult:
    fn = ns.get("fizzbuzz")
    if not callable(fn):
        return False, "No function named `fizzbuzz` was defined."
    try:
        out = fn(15)
    except Exception as exc:  # noqa: BLE001
        return False, f"Calling fizzbuzz(15) raised {type(exc).__name__}: {exc}"
    expected = [
        "1", "2", "Fizz", "4", "Buzz", "Fizz", "7", "8", "Fizz", "Buzz",
        "11", "Fizz", "13", "14", "FizzBuzz",
    ]
    if out != expected:
        return False, f"fizzbuzz(15) returned {out!r}, but expected {expected!r}."
    return True, "fizzbuzz(15) returned the correct list."


def _check_palindrome(ns: dict) -> CheckResult:
    fn = ns.get("is_palindrome")
    if not callable(fn):
        return False, "No function named `is_palindrome` was defined."
    cases = {
        "racecar": True,
        "Hello": False,
        "A man a plan a canal Panama": True,  # ignore spaces + case
        "": True,
    }
    for text, expected in cases.items():
        try:
            got = fn(text)
        except Exception as exc:  # noqa: BLE001
            return False, f"is_palindrome({text!r}) raised {type(exc).__name__}: {exc}"
        if bool(got) != expected:
            return False, (
                f"is_palindrome({text!r}) returned {got!r}, expected {expected}. "
                f"Remember to ignore spaces and capitalization."
            )
    return True, "is_palindrome handled all cases correctly."


def _check_word_count(ns: dict) -> CheckResult:
    fn = ns.get("word_count")
    if not callable(fn):
        return False, "No function named `word_count` was defined."
    text = "the quick brown fox the lazy dog the"
    expected = {"the": 3, "quick": 1, "brown": 1, "fox": 1, "lazy": 1, "dog": 1}
    try:
        got = fn(text)
    except Exception as exc:  # noqa: BLE001
        return False, f"word_count(...) raised {type(exc).__name__}: {exc}"
    if got != expected:
        return False, f"word_count returned {got!r}, expected {expected!r}."
    return True, "word_count returned the correct frequency dict."


TASKS = {
    "fizzbuzz": Task(
        name="fizzbuzz",
        spec=(
            "Define a function `fizzbuzz(n)` that returns a list of strings for the "
            "numbers 1..n inclusive. For multiples of 3 use 'Fizz', for multiples of 5 "
            "use 'Buzz', for multiples of both use 'FizzBuzz', otherwise the number as a "
            "string."
        ),
        check=_check_fizzbuzz,
    ),
    "palindrome": Task(
        name="palindrome",
        spec=(
            "Define a function `is_palindrome(s)` that returns True if the string `s` is "
            "a palindrome, ignoring spaces and capitalization, otherwise False."
        ),
        check=_check_palindrome,
    ),
    "wordcount": Task(
        name="wordcount",
        spec=(
            "Define a function `word_count(text)` that returns a dict mapping each "
            "whitespace-separated word to how many times it appears in `text`."
        ),
        check=_check_word_count,
    ),
}

DEFAULT_TASK = "fizzbuzz"
