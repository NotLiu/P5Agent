# P5Agent — Specification

A coding agent that turns a natural-language prompt into a **p5.js sketch** by first
generating a *target image*, then iteratively writing and refining p5.js code until the
**rendered sketch matches the target image** within a tolerance. The user interacts with
the agent through a web application.

---

## 1. Goal & Niche

- **Niche:** Creative-coding agent specialized for **p5.js**.
- **Core idea:** Ground code generation in a concrete visual target so the agent has an
  objective, measurable signal to optimize against (instead of free-form "looks good").
- **Pipeline (high level):**
  1. **Prompt -> Target Image** (text-to-image).
  2. **Target Image -> p5.js code** (vision-grounded code generation).
  3. **Render the code -> screenshot the canvas.**
  4. **Compare render vs. target image** (perceptual similarity).
  5. **Loop**: feed the error + render back to the model to revise the code.
- **Stop conditions (whichever comes first):**
  - Perceptual error `<= 20%` (i.e. CLIP cosine similarity `>= 0.80`), **or**
  - Loop depth reaches **10 iterations**.
- **Always surface:** total **token usage** and the current **stage** of the pipeline,
  for live visual confirmation in the UI.

---

## 2. Tech Stack

| Layer | Choice | Notes |
|---|---|---|
| Backend | **Python + FastAPI** | Hosts agent loop, model calls, comparison, streaming API. |
| Rendering | **Playwright (headless Chromium)** | Loads a p5.js sketch in an HTML harness, screenshots the canvas. |
| Vision metric | **CLIP** (open-clip, e.g. `ViT-B/32`) | Local embedding of both images; cosine similarity. |
| Image ops | **Pillow / numpy** | Resize, normalize, encode/decode screenshots. |
| Frontend | **React + Vite + TypeScript** | Web app: prompt input, stage tracker, image/code/render panels. |
| Styling/UI | TailwindCSS + lucide-react | Modern, clean UI. |
| Streaming | **SSE** (Server-Sent Events) | Backend pushes stage/iteration/token updates to the UI live. |

### Models (configurable via env, swappable behind an interface)
- **Code gen / revision / vision-critique LLM:** **Anthropic Claude** (multimodal — it can
  *see* both the target image and the current render when revising code). This is the
  primary ecosystem.
  - **Model routing menu:** the UI exposes a simple dropdown to pick the Claude model per
    run (e.g. an Opus / Sonnet / Haiku tier) to trade off quality vs. cost/latency.
- **Text-to-image:** ⚠️ **Claude has no native image generation**, so this single step uses a
  non-Anthropic provider. **Decision: cheapest option — `Flux.1 [schnell]`** on a serverless
  host (fal.ai / Replicate / Together), ~$0.003/image. It is the *only* non-Claude model in
  the pipeline and sits behind the `ImageGenerator` interface (swappable).
  - *Zero-cost fallback:* self-hosted Stable Diffusion (adds GPU/setup weight).
  - **Style steering:** prompt the image model for **p5-reproducible styles** ("flat
    geometric, minimal vector, bold solid shapes/colors") so the target stays inside
    p5.js's expressive range and the 20% CLIP threshold is actually reachable.
- **CLIP:** runs locally (CPU ok, GPU faster). Used only for the numeric stop condition
  (token-free measurement).

> All providers are accessed through thin interfaces so they can be replaced without
> touching the agent loop.

### Optional: "prompt-only" mode (cost-saver)
Skip text-to-image entirely; Claude self-critiques the render against the **prompt text**
each loop. Lower cost, but no numeric CLIP threshold (loop stops on Claude's judgment or
max loops). Offered as a toggle alongside the default image-grounded mode.

---

## 3. Error Metric — "20% error"

- **Definition:** `error = 1 - cosine_similarity(CLIP(render), CLIP(target))`.
- **Pass condition:** `error <= 0.20`  (similarity `>= 0.80`).
- **Why CLIP / perceptual:** robust to pixel-level jitter; rewards matching the *features* of
  the prompt rather than exact pixels — appropriate for generative sketches.
- **Normalization:** both images resized to the same square (e.g. 512x512) before embedding.
- **Reported each loop:** `similarity`, `error`, and whether the threshold was met.

---

## 4. The Agent Loop (control flow)

```
INPUT: prompt (natural language)

STAGE 1  GENERATE_IMAGE
  target_image = text_to_image(prompt)

STAGE 2  GENERATE_CODE        # iteration 0
  code = codegen(prompt, target_image)

STAGE 3  REFINEMENT LOOP      # iterations 1..10
  for i in 1..MAX_LOOPS (=10):
      render = playwright_render(code)            # screenshot canvas
      error  = 1 - clip_similarity(render, target_image)
      emit(stage=COMPARE, iteration=i, error=error, tokens=total_tokens)
      if error <= 0.20:
          break -> STAGE 4 (success)
      code = revise(prompt, target_image, render, error, prev_code)

STAGE 4  DONE
  return { code, target_image, final_render, error, iterations, total_tokens, status }
```

- **`status`** is `"converged"` (hit threshold) or `"max_loops"` (ran out of iterations).
- **Token accounting:** every model call returns usage; the loop accumulates a running total
  and emits it on each stage transition.

---

## 5. Minimal Core Abstractions

Keep the core tiny. Everything else is a plugin behind an interface.

- **`ImageGenerator`** — `generate(prompt) -> Image` (text-to-image provider).
- **`CodeGenerator`** — `generate(prompt, target) -> (code, usage)` and
  `revise(prompt, target, render, error, prev_code) -> (code, usage)`.
- **`Renderer`** — `render(code) -> Image` (Playwright headless canvas screenshot).
- **`Comparator`** — `compare(a, b) -> similarity` (CLIP cosine).
- **`AgentLoop`** — orchestrates the four stages, owns stop conditions, token totals, and
  emits `StageEvent`s.
- **`StageEvent`** — `{ stage, iteration, error, similarity, tokens, status, payload }`
  streamed to the frontend.

**Stages enum:** `GENERATE_IMAGE -> GENERATE_CODE -> RENDER -> COMPARE -> REVISE -> DONE`.

---

## 6. p5.js Rendering Harness

- A static HTML template embeds the p5.js library and a placeholder for the generated sketch.
- Playwright loads it, waits for the canvas to be drawn (and for any animation to settle on
  a deterministic frame — e.g. force a fixed frame via `noLoop()` / a seeded draw), then
  screenshots the `<canvas>` element.
- **Determinism concerns to handle later:** random seeds, time-based animation, async asset
  loads. The harness should pin a single representative frame for fair comparison.

---

## 7. Web App (Frontend) — Required Views

- **Prompt bar:** enter natural-language prompt, start run.
- **Model routing menu:** simple dropdown to pick the Claude model tier for the run
  (Opus / Sonnet / Haiku); optional toggle for **image-grounded vs. prompt-only** mode.
- **Stage tracker:** live pipeline stepper highlighting the current stage (visual confirmation).
- **Token meter:** running total token usage, updated live.
- **Target image panel:** the generated reference image.
- **Render panel:** the current sketch screenshot per iteration.
- **Code panel:** the current p5.js code (read-only viewer; editable later).
- **Iteration/error readout:** loop depth `i/10` and current error `%`.
- **Result state:** final status (`converged` / `max_loops`), final code, and a
  **download** action for the rendered result (final canvas screenshot) + the `.js` code.

---

## 8. API Surface (initial)

- `POST /api/run` — body `{ prompt, model, mode }` (`model` = chosen Claude tier;
  `mode` = `image_grounded` | `prompt_only`). Starts a run, returns a `run_id`.
- `GET  /api/runs/{run_id}/events` — **SSE** stream of `StageEvent`s.
- `GET  /api/runs/{run_id}` — final result snapshot.
- `GET  /api/runs/{run_id}/download` — final rendered image (PNG) and/or the p5.js code.
- `GET  /api/models` — available Claude model tiers for the routing menu.

---

## 9. Configuration & State

- `.env` for API keys + model names (Anthropic API key + Claude tiers, image-gen provider
  key/model, CLIP model).
- Constants: `MAX_LOOPS = 10`, `ERROR_THRESHOLD = 0.20`, `IMAGE_SIZE = 512`.
- **Persistence:** **in-memory only, per session** (no database). Runs live in a process
  dictionary keyed by `run_id` and are discarded when the server restarts.
- **Download:** the final rendered screenshot and generated code are kept in memory for the
  session so the user can download them via `/api/runs/{run_id}/download`.

---

## 10. Proposed Project Structure (to scaffold empty)

```
P5Agent/
  backend/
    app/
      main.py                # FastAPI app + routes (empty stub)
      agent/
        loop.py              # AgentLoop orchestration (empty stub)
        stages.py            # Stage enum + StageEvent (empty stub)
      providers/
        image_generator.py   # ImageGenerator interface + impl (empty stub)
        code_generator.py    # CodeGenerator interface + impl (empty stub)
        renderer.py          # Playwright Renderer (empty stub)
        comparator.py        # CLIP Comparator (empty stub)
      harness/
        sketch_template.html # p5.js render harness (empty stub)
      config.py              # constants + env loading (empty stub)
    requirements.txt
    .env.example
  frontend/
    (Vite + React + TS app; panels listed in section 7, empty stubs)
  README.md
  SPEC.md                    # this file
```

> Per the dev plan: scaffolding will create the **files/structure and interface signatures
> only**, leaving implementations empty so the basics can be built by hand.

---

## 10b. Build Phases (Roadmap)

The project is built in two deliberate phases so the core agent mechanics are learned by hand.

### Phase 1 — Agent Harness UI (scaffold + guided self-implementation)
Goal: stand up the **web app shell** and the **observability surface** that makes agent
behavior visible, then hand-implement the wiring to learn how a harness works.
- **Provided (scaffolded):** layout, panels from §7, component file structure, types for
  `StageEvent`, a mock/fake run source so the UI can be exercised without real models.
- **Self-implemented (with guidance):** the **state machine + SSE event handling** that
  drives the stage tracker, token meter, and iteration/error readout from `StageEvent`s.
  This is the "how agents work behind the scenes" learning surface — left as guided stubs.
- **Done when:** the UI can run end-to-end against a **fake event stream** (no real models),
  correctly showing stage transitions, token totals, iterations, and download.

### Phase 2 — p5.js Codegen + Image-Revision Loop (the niche)
Goal: replace the fake source with the real agent.
- Implement `ImageGenerator` (Flux schnell), `CodeGenerator` (Claude), `Renderer`
  (Playwright), `Comparator` (CLIP), and the `AgentLoop` orchestration + stop conditions.
- Wire the real SSE stream from `POST /api/run` into the Phase 1 UI.
- **Done when:** a natural-language prompt drives a real converge-or-max-loops run with live
  stage/token updates and a downloadable result.

---

## 11. Decisions & Open Questions

**Decided**
- **LLM ecosystem:** Anthropic **Claude** for codegen/revision/vision-critique, exposed via a
  **model routing menu** (Opus / Sonnet / Haiku tiers).
- **Image generation:** **`Flux.1 [schnell]`** (cheapest, ~$0.003/img) via serverless host,
  steered toward p5-reproducible styles. Behind the `ImageGenerator` interface.
- **Error metric:** local CLIP cosine, `error <= 0.20` to converge.
- **Persistence:** in-memory per session, no DB; **download** of rendered result + code.

**Still open**
- **CLIP runtime**: `open-clip` local vs. a hosted embedding endpoint.
- **Animation determinism**: which single frame to capture for animated sketches.
- **Concurrency**: single run at a time vs. multiple parallel runs.
