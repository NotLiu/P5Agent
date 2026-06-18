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
| **Database** | AWS DynamoDB (users + sketches) |
| **Auth** | JWT (bcrypt + python-jose) |
| **LLM** | Anthropic Claude (code generation + visual evaluation) |
| **Rendering** | Playwright (headless Chromium, screenshots p5.js canvas) |

## Quick Start

### Prerequisites
- Node.js 18+
- Python 3.10+
- Docker (for DynamoDB Local)
- An [Anthropic API key](https://console.anthropic.com/) (for running sketches)

### 1. Start DynamoDB Local

```bash
docker compose up -d
```

This starts DynamoDB Local on port 8787 via the included `docker-compose.yml`.

### 2. Create Tables

```bash
cd backend
pip install -r requirements.txt
python scripts/setup_dynamodb.py --local
```

### 3. Configure Environment

```bash
cd backend
cp .env.example .env
# Edit .env — the defaults work for local DynamoDB,
# just add your ANTHROPIC_API_KEY for running sketches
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

## Database Setup

P5Agent uses two DynamoDB tables for user auth and sketch persistence.

### Option A: DynamoDB Local (default for development)

Run DynamoDB Local via the included Docker Compose:

```bash
docker compose up -d     # starts on port 8787
cd backend
python scripts/setup_dynamodb.py --local   # creates both tables
```

The default `.env.example` is already configured for local. No AWS account needed.

### Option B: AWS Cloud (for production / shared access)

DynamoDB provides 25 GB + 25 RCU/WCU free forever. Set up:

1. Run the same setup script without `--local` (uses your AWS credentials):
   ```bash
   python scripts/setup_dynamodb.py
   ```
2. Remove `AWS_ENDPOINT_URL` from `.env` and set real `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`.

### Switching between local and cloud

The only difference is the `AWS_ENDPOINT_URL` env var:
- **Set** `AWS_ENDPOINT_URL=http://localhost:8787` → DynamoDB Local
- **Unset** / remove `AWS_ENDPOINT_URL` → AWS Cloud (uses standard AWS credential chain)

---

## Environment Variables

Copy `backend/.env.example` to `backend/.env`:

```env
# Anthropic (needed for running sketches)
ANTHROPIC_API_KEY=sk-ant-...

# DynamoDB — defaults are for local development
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=local
AWS_SECRET_ACCESS_KEY=local
AWS_ENDPOINT_URL=http://localhost:8787   # remove for AWS cloud
DYNAMODB_USERS_TABLE=p5agent-users
DYNAMODB_SKETCHES_TABLE=p5agent-sketches

# Auth
JWT_SECRET=change-me-to-a-random-secret
JWT_EXPIRY_HOURS=72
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
│   │   ├── db.py                # DynamoDB client + CRUD helpers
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
│   ├── scripts/
│   │   └── setup_dynamodb.py  # Creates tables (local or cloud)
│   ├── requirements.txt
│   └── .env.example
├── docker-compose.yml           # DynamoDB Local container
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
