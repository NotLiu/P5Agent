# P5Agent

**P5Agent is a creative-coding agent that turns a natural-language prompt into a
[p5.js](https://p5js.org/) sketch.** It writes p5.js code, renders it in a real
browser, judges the result, and revises — looping until the render matches the
prompt or it runs out of attempts. You drive the whole thing from a web dashboard
that shows the agent's progress live.

This README describes the **first edition** of the project: the end-to-end slice
that is implemented and runnable today.

```
prompt ──► CodeGenerator (Claude) ──► Renderer (Playwright) ──► Evaluator (Claude vision)
              ▲                                                        │ error + feedback
              └──────────────────── revise ◄───────────────────────────┘
                         stop when error ≤ threshold or max loops
```

## What's in the first edition

The project is split into two primary components plus a learning prototype:

| Component | Path | Role |
|---|---|---|
| **Backend** | `backend/` | FastAPI service that runs the agent loop (Claude code generation → Playwright render → Claude-vision evaluation → revise) and streams progress to the UI over Server-Sent Events. **Primary.** |
| **Frontend** | `frontend/` | React + Vite + TypeScript dashboard: prompt bar, model menu, stage tracker, token meter, and live render/code panels. **Primary.** |
| `agent-lab/` | `agent-lab/` | A small CLI prototype used as a learning exercise while figuring out the agent loop. Not part of the runtime; kept for reference only. |

The current slice runs in **prompt-only** mode: there is no separate text-to-image
target step — the feedback signal is Claude's **vision** judging the render against
the prompt each loop. (Image-grounded mode with a generated target image + CLIP
similarity is specced in [`SPEC.md`](./SPEC.md) as a later phase.)

## The core flow

1. **Generate code** — Claude writes a self-contained p5.js sketch from the prompt
   (`backend/app/providers/code_generator.py`).
2. **Render** — Playwright loads the sketch in headless Chromium and screenshots the
   `<canvas>` (`backend/app/providers/renderer.py`).
3. **Compare** — Claude vision critiques the render against the prompt and returns an
   `error` + written feedback (`backend/app/providers/evaluator.py`).
4. **Revise** — the feedback is fed back in to produce a better sketch.
5. **Done** — the loop stops when `error ≤ 0.20` (`converged`) or it hits 10 loops
   (`max_loops`).

`AgentLoop.run()` (`backend/app/agent/loop.py`) orchestrates these steps and yields a
`StageEvent` at each transition; the frontend's `useAgentRun` hook reduces that event
stream into the dashboard's state.

## Quick start

You need an **`ANTHROPIC_API_KEY`** (Claude does the code generation and the vision
evaluation).

### Backend

```bash
cd backend
pip install -r requirements.txt
playwright install chromium        # one-time: headless browser for rendering
cp .env.example .env               # then add your ANTHROPIC_API_KEY
uvicorn app.main:app --reload --port 8000
```

Health check: <http://localhost:8000/api/health>

Render smoke test (no API key needed): `python scripts/check_render.py`
End-to-end smoke test (real API calls): `python scripts/smoke_run.py "a red circle on a blue background"`

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Open <http://localhost:5173>, type a prompt (e.g. *"a glowing sun over a calm sea"*),
pick a Claude tier, and click **Run**. The stage tracker animates, the token meter
ticks, and the render + code panels update each loop until the run converges.

## Configuration

- `backend/app/config.py` — Claude model tiers, `MAX_LOOPS` (10), `ERROR_THRESHOLD`
  (0.20), and `CANVAS_SIZE` (512).
- `frontend` — set `VITE_BACKEND_URL` if the backend isn't on `http://localhost:8000`.

## Further reading

- [`SPEC.md`](./SPEC.md) — full design, including the later image-grounded (Flux + CLIP)
  phase.
- `backend/README.md` and `frontend/README.md` — component-level details.
