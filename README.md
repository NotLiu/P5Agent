# P5Agent

A creative-coding agent that turns natural-language prompts into **p5.js sketches**. Powered by Claude, it iteratively generates, renders, and refines code until the sketch matches your vision — with real-time chat-based revisions and pause/resume controls.

![P5Agent — Solar system sketch converged at 18% error](https://outpostai.devinenterprise.com/attachments/2b8483dd-a5c5-474a-a38f-a82c30ac692c/ss_9280670a.png)

## Features

- **Text-to-Sketch Generation** — Describe what you want in plain English, and the agent writes p5.js code, renders it in a headless browser, and evaluates how closely the output matches your prompt.
- **Self-Correcting Iteration Loop** — The agent runs up to 5 loops of render → evaluate → revise. Each loop uses Claude to critique the current render and rewrite the code. The loop converges early if the perceptual error drops below 20%.
- **Conversational Revisions** — Send messages mid-run to steer the output. Your revision is injected as additional context into the next code generation call. Each revision extends the loop by +2 iterations (hard cap: 15).
- **Pause / Resume Controls** — Pause the loop after the current iteration finishes, inspect the output, then resume or send a revision. Revisions while paused auto-resume the loop.
- **Real-Time Chat Panel** — A 50/50 split layout with a chat panel on the left showing agent progress (renders, evaluator feedback, error percentages) and the live sketch + code on the right.
- **Iteration Timeline** — Scrub through past iterations to compare renders and code at each step. Each iteration shows its error percentage.
- **Model & Mode Selection** — Choose between Claude Sonnet and Haiku, and between image-grounded (generates a target image first) and prompt-only modes.
- **Error Recovery** — If the generated code has syntax errors, the evaluator flags it at 100% error and the loop self-corrects in the next iteration.

### Demo

[Watch a full feature test recording](https://outpostai.devinenterprise.com/attachments/13211265-ffb2-42da-95f0-f5a07c590e5d/rec-c698be47-afd2-485b-863d-6ded1635da62-edited.mp4) showing sketch generation, iterative refinement, convergence, error recovery, and iteration timeline scrubbing.

![P5Agent — Bouncing ball sketch after 5 iterations](https://outpostai.devinenterprise.com/attachments/49860306-c704-41fd-8957-995de885448a/ss_38e76ad3.png)

## Architecture

| Layer | Stack |
|-------|-------|
| **Frontend** | React + Vite + TypeScript + TailwindCSS |
| **Backend** | Python + FastAPI + Uvicorn |
| **Database** | PostgreSQL — typed async access via [SQLC](https://sqlc.dev/) (`asyncpg`/SQLAlchemy), schema/migrations managed by [Atlas](https://atlasgo.io/) |
| **Auth** | JWT (bcrypt + python-jose) |
| **LLM** | Anthropic Claude (code generation + visual evaluation) |
| **Rendering** | Playwright (headless Chromium, screenshots p5.js canvas) |
| **Deployment** | Single Docker container on [Railway](https://railway.app/) with a managed Postgres add-on |

## Quick Start

### Prerequisites
- Node.js 22+
- Python 3.12+
- Docker (for local Postgres)
- [`sqlc`](https://sqlc.dev/) 1.27.0 and [`atlas`](https://atlasgo.io/) CLIs
- An [Anthropic API key](https://console.anthropic.com/) (for running sketches)

### 1. Start Local Postgres

```bash
docker run -d --name p5agent-postgres \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=p5agent \
  -p 5433:5432 postgres:16
```

This matches the default `DATABASE_URL` in `.env.example` (`localhost:5433`).

### 2. Configure Environment

```bash
cd backend
cp .env.example .env
# Edit .env — the defaults work for local Postgres,
# just add your ANTHROPIC_API_KEY for running sketches
pip install -r requirements.txt
```

### 3. Generate the DB Layer & Apply Migrations

```bash
cd backend
sqlc generate                                  # generates app/db_gen/ (gitignored)
set -a; . ./.env; set +a                        # load DATABASE_URL
atlas migrate apply --dir "file://db/migrations" --url "$DATABASE_URL"
```

### 4. Start Backend

```bash
cd backend
playwright install chromium
uvicorn app.main:app --reload --port 8000
```

### 5. Start Frontend

```bash
cd frontend
npm install
npm run dev
# Opens at http://localhost:5173
```

---

## Database

P5Agent persists users and sketches in **PostgreSQL** via two layers:

- **[SQLC](https://sqlc.dev/)** compiles the SQL in `backend/db/queries/*.sql` (against `backend/db/schema.sql`) into a typed async querier at `backend/app/db_gen/`. This directory is **gitignored and generated at build time** — run `sqlc generate` after cloning and whenever queries change. `backend/app/db.py` is a thin async wrapper over the generated querier (`asyncpg` + SQLAlchemy).
- **[Atlas](https://atlasgo.io/)** manages the schema declaratively. The desired schema lives in `backend/db/schema.sql`; versioned migrations live in `backend/db/migrations/`.

### Apply migrations

```bash
cd backend
set -a; . ./.env; set +a
atlas migrate apply --dir "file://db/migrations" --url "$DATABASE_URL"   # idempotent
```

### Change the schema

```bash
cd backend
# 1. edit db/schema.sql
atlas migrate diff <name> \
  --dir "file://db/migrations" --to "file://db/schema.sql" \
  --dev-url "docker://postgres/16/dev"
# 2. commit the generated migration, then re-run `sqlc generate` if queries changed
```

CI validates the migrations (`atlas migrate validate`) and regenerates the SQLC layer on every push.

---

## Environment Variables

Copy `backend/.env.example` to `backend/.env`:

```env
# Anthropic (needed for running sketches)
ANTHROPIC_API_KEY=sk-ant-...

# Database (Postgres). Local dev matches `docker run postgres:16 -p 5433:5432`.
# On Railway this is injected automatically by the Postgres add-on.
# Both postgresql:// and postgres:// are accepted (asyncpg driver applied automatically).
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/p5agent

# Auth
JWT_SECRET=change-me-to-a-random-secret
JWT_EXPIRY_HOURS=72

# CORS (dev only; production serves the frontend same-origin)
# CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
```

---

## API Endpoints

### Auth

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/api/auth/register` | Public | Create account → `{token, user}` |
| `POST` | `/api/auth/login` | Public | Login → `{token, user}` |
| `GET` | `/api/auth/me` | Bearer | Get current user profile |
| `PUT` | `/api/auth/me` | Bearer | Update profile (display_name, email) |

### Sketches (authenticated)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/sketches?page=1&limit=10` | Bearer | List own sketches (paginated) |
| `GET` | `/api/sketches/{sketch_id}` | Bearer | Get single sketch detail |
| `DELETE` | `/api/sketches/{sketch_id}` | Bearer | Delete own sketch |

### Public Profiles

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/users/{username}` | Public | Public profile |
| `GET` | `/api/users/{username}/sketches?page=1&limit=10` | Public | Public sketch history (excludes p5_code) |

### Agent

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/api/run` | Optional | Start agent run (SSE stream). Saves to DB if authenticated |
| `POST` | `/api/run/{run_id}/message` | Public | Send a revision message mid-run (queued until current iteration completes) |
| `POST` | `/api/run/{run_id}/pause` | Public | Pause the loop after the current iteration |
| `POST` | `/api/run/{run_id}/resume` | Public | Resume a paused loop |
| `POST` | `/api/render` | Public | Render p5.js code → image |
| `GET` | `/api/health` | Public | Health check |

### Request/Response Examples

**Register:**
```json
POST /api/auth/register
{ "email": "user@example.com", "username": "alice", "password": "secret123" }
→ { "token": "eyJ...", "user": { "user_id": "...", "username": "alice", ... } }
```

**Start a run:**
```json
POST /api/run
Authorization: Bearer <token>
{ "prompt": "a spinning galaxy", "model": "claude-sonnet", "mode": "prompt_only" }
→ SSE stream of StageEvent objects
```

---

## Frontend Routes

| Path | Page | Description |
|------|------|-------------|
| `/` | Home | Landing page with project overview |
| `/sketch` | Sketch | The agent harness (prompt → code → render loop) |
| `/login` | Login | Login/Register forms |
| `/dashboard/:username` | Dashboard | User profile + sketch history (shareable) |

### Dashboard Visibility

- **Public** (`/dashboard/alice` when not logged in as Alice): Shows display name, join date, and read-only sketch history
- **Owner** (logged in as Alice viewing `/dashboard/alice`): Additionally shows account settings editor and delete buttons on sketches

---

## Sketch Data Model

Each completed run (when authenticated) is persisted with:

| Field | Description |
|-------|-------------|
| `sketch_id` | UUID |
| `user_id` | Owner reference |
| `prompt` | Original natural-language prompt |
| `mode` | `image_grounded` or `prompt_only` |
| `model` | Claude tier used (e.g. `claude-sonnet`) |
| `token_usage` | Total tokens consumed |
| `status` | `converged` or `max_loops` |
| `error` | Final perceptual error (0–1) |
| `p5_code` | Full generated p5.js source |
| `created_at` | ISO 8601 timestamp |

---

## Project Structure

```
P5Agent/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app + route registration
│   │   ├── auth.py              # JWT auth (bcrypt + python-jose)
│   │   ├── db.py                # Async wrappers over the SQLC-generated querier (app/db_gen)
│   │   ├── config.py            # Constants + env loading
│   │   ├── schemas.py           # Pydantic models (StageEvent, etc.)
│   │   ├── sse.py               # SSE streaming bridge + sketch auto-save
│   │   ├── routes/
│   │   │   ├── auth_routes.py   # /api/auth/* endpoints
│   │   │   └── sketch_routes.py # /api/sketches/* + /api/users/* endpoints
│   │   ├── agent/
│   │   │   ├── loop.py          # AgentLoop (generate → render → evaluate → revise)
│   │   │   └── run_session.py   # RunSession (message queue, pause/resume controls)
│   │   └── providers/
│   │       ├── code_generator.py
│   │       ├── evaluator.py
│   │       ├── image_search.py
│   │       └── renderer.py
│   ├── db/
│   │   ├── schema.sql           # Desired Postgres schema (source of truth for Atlas)
│   │   ├── queries/             # SQLC query definitions (users.sql, sketches.sql)
│   │   └── migrations/          # Atlas versioned migrations
│   ├── scripts/                 # Smoke-test + render-check utilities
│   ├── sqlc.yaml                # SQLC config (generates app/db_gen)
│   ├── requirements.txt
│   └── .env.example
├── Dockerfile                   # Single-container build (frontend + backend + Chromium)
├── .github/workflows/ci.yml     # Lint, SQLC generate, Atlas validate, frontend build
├── frontend/
│   ├── src/
│   │   ├── App.tsx              # Router shell (BrowserRouter + routes)
│   │   ├── contexts/
│   │   │   └── AuthContext.tsx  # JWT state management
│   │   ├── pages/
│   │   │   ├── HomePage.tsx
│   │   │   ├── SketchPage.tsx   # Agent harness UI
│   │   │   ├── LoginPage.tsx
│   │   │   └── DashboardPage.tsx
│   │   ├── components/
│   │   │   ├── Navbar.tsx
│   │   │   ├── ChatPanel.tsx       # Conversational revision UI
│   │   │   ├── ChatMessage.tsx     # Individual chat message bubble
│   │   │   ├── SketchHistoryItem.tsx
│   │   │   ├── Pagination.tsx
│   │   │   └── ... (existing components)
│   │   ├── hooks/
│   │   │   └── useAgentRun.ts
│   │   └── lib/
│   │       ├── api.ts           # Typed fetch helpers
│   │       └── realEventSource.ts
│   ├── package.json
│   └── vite.config.ts
├── SPEC.md
└── agent-lab/                   # Learning prototype (not part of main app)
```
