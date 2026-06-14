# P5Agent — Backend (Phase 2, prompt-only slice)

A FastAPI service that runs the creative-coding agent loop and streams `StageEvent`s
to the frontend over Server-Sent Events. This slice is **prompt-only**: no Flux
target image and no CLIP — the feedback signal is Claude's **vision** judging the
render against the prompt.

```
prompt ──► CodeGenerator (Claude) ──► Renderer (Playwright) ──► Evaluator (Claude vision)
              ▲                                                        │ error + feedback
              └──────────────────── revise ◄───────────────────────────┘
```

## Setup

```bash
pip install -r requirements.txt
playwright install chromium        # one-time: downloads the headless browser
copy .env.example .env             # add your ANTHROPIC_API_KEY  (bash: cp)
```

## What's provided vs. what you implement

**Provided (plumbing):**
- `app/main.py` — `POST /api/run` SSE endpoint.
- `app/sse.py` — runs your (sync) loop in a thread, streams events.
- `app/schemas.py` — `StageEvent` (mirrors `frontend/src/types.ts`).
- `app/providers/renderer.py` + `templates/sketch.html` — p5.js → PNG.
- `app/providers/evaluator.py` — vision critique → `(error, feedback)`.
- `app/util.py` — `parse_code_block`.

**You implement (the agent brain):**
- `app/providers/code_generator.py` — the p5.js system prompt + `generate` / `revise`.
- `app/agent/loop.py` — `AgentLoop.run()` generator that yields `StageEvent`s.

Until those are implemented, the server boots and `/api/health` works, but
`/api/run` will emit a `DONE` event carrying a `NotImplementedError` message.

## Run

```bash
uvicorn app.main:app --reload --port 8000
```

Health check: http://localhost:8000/api/health

## Smoke-test the renderer (no API key needed)

```bash
python scripts/check_render.py
```

Writes `render_sample.png` from a hard-coded sketch — confirms Playwright/Chromium work.
