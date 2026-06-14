"""
agent.py  —  *** YOUR IMPLEMENTATION GOES HERE ***

This is the agent's "brain": the system prompt, the messages you send, the model
call, the parsing, and the control loop. The environment (environment.py) and the
tasks (tasks.py) are provided; you wire the loop that ties them together.

Implement the five pieces in this order. Each currently raises NotImplementedError
so running the file tells you exactly what to build next.

  1. SYSTEM_PROMPT
  2. build_user_message(...)
  3. extract_code(...)
  4. call_claude(...)
  5. run_agent(...)

Read the comments above each piece — they explain the AGENT CONCEPT, not just the
mechanics.
"""

from __future__ import annotations

import os
import sys

from dotenv import load_dotenv
from anthropic import Anthropic

import printer
from environment import run as run_in_environment
from tasks import TASKS, DEFAULT_TASK, Task

load_dotenv()

# The model that does the "thinking". Swap tiers here (this is the CLI analog of
# the model routing menu in the web app).
# Your account exposes the Claude 4.x family. Swap tiers here:
#   claude-haiku-4-5-20251001   (cheapest / fastest — fine for this lab)
#   claude-sonnet-4-5-20250929  (balanced)
#   claude-opus-4-8             (highest quality)
MODEL = "claude-haiku-4-5-20251001"
MAX_TOKENS = 1024

# The Anthropic client reads ANTHROPIC_API_KEY from the environment / .env.
client = Anthropic()


# =============================================================================
# 1. SYSTEM PROMPT
# -----------------------------------------------------------------------------
# CONCEPT: The system prompt sets the model's ROLE and the RULES of the game for
# the whole conversation. It is sent once (as the `system` argument) and persists
# across every turn. This is THE answer to "where do you define the system prompt".
#
# A good system prompt for a coding agent usually states:
#   - who the model is ("you are a Python coding agent")
#   - the output contract ("respond with exactly one ```python code block, nothing else")
#   - constraints ("define the requested function; no example usage; no prints")
#
# Why the output contract matters: your extract_code() (#3) depends on a predictable
# format. The system prompt is how you make the model's output parseable.
# =============================================================================
SYSTEM_PROMPT = (
    "You are a Python coding agent. Given a task, write a single Python solution "
    "that defines exactly the function(s) requested — no example usage, no prints, "
    "no input() calls. Respond with one ```python code block containing only that "
    "code. If you are given previous code and feedback, fix the code so it satisfies "
    "the feedback."
)


# =============================================================================
# 2. BUILD THE USER MESSAGE FOR ONE ATTEMPT
# -----------------------------------------------------------------------------
# CONCEPT: This is where "agentic" behavior lives. On attempt 1 you just state the
# task. On later attempts you ALSO include the previous code and the environment's
# feedback, and ask the model to FIX it. Feeding the observation back into the next
# prompt is the core loop that lets the agent self-correct.
#
# In P5Agent, this is the exact same idea: "here is your last sketch, here is the
# render, the error is 34%, revise it."
#
# Return a single string (the user turn's text).
# =============================================================================
def build_user_message(
    task: Task,
    attempt: int,
    last_code: str | None,
    last_feedback: str | None,
) -> str:
    # TODO:
    #   - if attempt == 1 (or last_code is None): return the task spec.
    #   - otherwise: return spec + the previous code + last_feedback + "fix it".

    if attempt == 1 or last_code is None:
        return task.spec
    else:
        return task.spec + "\n Previous code: " + last_code + "\n Previous feedback:" + last_feedback + "\n Fix it according to the given feedback."
    # raise NotImplementedError("Implement build_user_message (#2).")


# =============================================================================
# 3. PARSE CODE OUT OF THE MODEL REPLY
# -----------------------------------------------------------------------------
# CONCEPT: The model returns text. The environment needs runnable code. You must
# extract the code from the reply. If you specified a ```python fenced block in the
# system prompt, parse that out here. Be lenient: fall back to the raw text if no
# fence is found.
# =============================================================================
def extract_code(reply_text: str) -> str:
    # TODO: pull the code out of a ```python ... ``` block (or ``` ... ```).
    #       Hint: str.split on the fences, or use the `re` module.
    block = reply_text.split("```")[1]
    if block.startswith("python"):
        block = block[len("python"):]

    return block
    # raise NotImplementedError("Implement extract_code (#3).")


# =============================================================================
# 4. CALL THE MODEL
# -----------------------------------------------------------------------------
# CONCEPT: One turn of inference. You pass the system prompt + the running list of
# messages, and you get back text plus token usage. Tracking usage here is how the
# token meter gets its numbers.
#
# Anthropic SDK shape (for reference):
#   resp = client.messages.create(
#       model=MODEL,
#       max_tokens=MAX_TOKENS,
#       system=SYSTEM_PROMPT,
#       messages=messages,          # list of {"role": "user"|"assistant", "content": str}
#   )
#   text  = resp.content[0].text
#   used  = resp.usage.input_tokens + resp.usage.output_tokens
#
# Return a tuple: (text, tokens_used).
# =============================================================================
def call_claude(messages: list[dict]) -> tuple[str, int]:
    # TODO: call client.messages.create(...) and return (text, tokens_used).
    response = client.messages.create(
        model=MODEL,
        max_tokens = MAX_TOKENS,
        system=SYSTEM_PROMPT,
        messages=messages
    )
    text = response.content[0].text
    used = response.usage.input_tokens + response.usage.output_tokens

    return (text, used)

# =============================================================================
# 5. THE AGENT LOOP
# -----------------------------------------------------------------------------
# CONCEPT: This orchestrates everything. The skeleton below shows the shape using
# the printer for tracing. Fill in the TODOs. Keep a running `messages` list so the
# model sees the full conversation (its own prior replies + your feedback).
#
# Loop, for each attempt up to max_attempts:
#   a. build the user message (#2) and append it to `messages`
#   b. call the model (#4); add tokens to the running total; append the assistant
#      reply to `messages`
#   c. parse code (#3)
#   d. run it in the environment -> Observation
#   e. if observation.passed: stop (success)
#      else: remember code + feedback for the next attempt
# Stop when passed or attempts run out.
# =============================================================================
def run_agent(task: Task, max_attempts: int = 5) -> bool:
    printer.banner(f"TASK: {task.name}\n{task.spec}")

    messages: list[dict] = []
    total_tokens = 0
    last_code: str | None = None
    last_feedback: str | None = None

    for attempt in range(1, max_attempts + 1):
        printer.attempt_header(attempt, max_attempts)

        # TODO (a): build the user message and append {"role": "user", ...} to messages.
        user_message = build_user_message(task, attempt, last_code, last_feedback)
        messages.append({"role":"user", "content":user_message})
        # TODO (b): call the model, update total_tokens, append the assistant reply.
        claude_response = call_claude(messages)

        messages.append({"role":"assistant", "content": claude_response[0]})
        total_tokens += claude_response[1]
        # TODO (c): extract the code from the reply.
        last_code = extract_code(claude_response[0])
        printer.step("code", last_code)
        # TODO (d): observation = run_in_environment(code, task)
        observation = run_in_environment(last_code, task)
        printer.step("observation", str(observation))
        printer.tokens(total_tokens)
        # TODO (e): print the observation; if passed -> return True; else update
        #           last_code / last_feedback and continue.
        if observation.passed:
            printer.result(True, attempt)
            return True
        else:
            last_feedback = observation.feedback

        # raise NotImplementedError("Implement the run_agent loop body (#5).")

    printer.result(False, max_attempts)
    return False


def main() -> None:
    if not os.getenv("ANTHROPIC_API_KEY"):
        sys.exit("Set ANTHROPIC_API_KEY in a .env file first (see .env.example).")

    task_name = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_TASK
    task = TASKS.get(task_name)
    if task is None:
        sys.exit(f"Unknown task '{task_name}'. Available: {', '.join(TASKS)}")

    run_agent(task)


if __name__ == "__main__":
    main()
