# Agent Lab — a minimal agent loop, by hand

A tiny standalone exercise to learn **how an agent actually works** before building the
full P5Agent. No web app, no image rendering, no frameworks — just the core loop:

```
        ┌─────────────────────────────────────────────┐
        │                                             │
   build prompt ──► call model ──► parse code ──► run in environment
        ▲                                             │
        │                                             ▼
        └──────────── feed observation back ◄──── observe (pass/fail + feedback)
```

This IS an agent: a loop where the model **acts** (writes code), the environment
**observes** the result, and the observation is **fed back** so the model can self-correct
until a goal is met or it runs out of attempts.

## How this maps to P5Agent (Phase 2)

| Agent Lab (here)            | P5Agent (later)                          |
| --------------------------- | ---------------------------------------- |
| system prompt: "you write Python" | system prompt: "you write p5.js sketches" |
| `environment.run` = exec + assert | Renderer (Playwright) + Comparator (CLIP) |
| observation = pass/fail + error   | observation = render image + 20% error    |
| stop: tests pass / max attempts   | stop: error ≤ 20% / 10 loops              |

Everything you build here transfers directly.

## What's provided (so you focus on the agent, not boilerplate)

- `environment.py` — runs the model's code and returns an **Observation** (passed + feedback).
- `tasks.py` — a few sample coding tasks with their checks.
- `printer.py` — pretty console tracing so you can SEE each step of the loop.

## What YOU implement (the learning surface, in `agent.py`)

1. **`SYSTEM_PROMPT`** — the instructions/role you send the model. *This is the answer to
   "where do you define the system prompt".*
2. **`build_user_message(...)`** — the per-attempt message, including the previous code +
   observation feedback on retries. (This feedback is what makes it agentic.)
3. **`extract_code(...)`** — pull the code out of the model's reply.
4. **`call_claude(...)`** — the actual Anthropic API call; return text + tokens used.
5. **`run_agent(...)`** — the control loop: build → call → parse → run → observe → repeat,
   tracking tokens and stopping on success or `max_attempts`.

## Setup

```bash
pip install -r requirements.txt
copy .env.example .env   # then put your real key in .env  (PowerShell: copy; bash: cp)
```

Add your key to `.env`:

```
ANTHROPIC_API_KEY=sk-ant-...
```

## Run

```bash
python agent.py            # runs the first task
python agent.py palindrome # run a specific task by name
```

Until you implement the stubs, it will raise `NotImplementedError` with a pointer to the
next thing to write. Implement them in the order listed above.
