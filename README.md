# P5Agent

A creative-coding agent that turns natural-language prompts into **p5.js sketches**. Powered by Claude, it iteratively generates, renders, and refines code until the sketch matches your vision.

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
- An [Anthropic API key](https://console.anthropic.com/)
- AWS credentials (for DynamoDB — see [Database Setup](#database-setup))

### Backend

```bash
cd backend
cp .env.example .env
# Fill in ANTHROPIC_API_KEY, AWS credentials, JWT_SECRET
pip install -r requirements.txt
playwright install chromium
uvicorn app.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install
npm run dev
# Opens at http://localhost:5173
```

---

## Database Setup

P5Agent uses two DynamoDB tables for user auth and sketch persistence.

### Option A: AWS Free Tier (recommended for production)

DynamoDB provides 25 GB + 25 RCU/WCU free forever. Create the tables via AWS CLI:

```bash
# Users table
aws dynamodb create-table \
  --table-name p5agent-users \
  --attribute-definitions \
    AttributeName=user_id,AttributeType=S \
    AttributeName=email,AttributeType=S \
    AttributeName=username,AttributeType=S \
  --key-schema AttributeName=user_id,KeyType=HASH \
  --global-secondary-indexes \
    '[{"IndexName":"email-index","KeySchema":[{"AttributeName":"email","KeyType":"HASH"}],"Projection":{"ProjectionType":"ALL"},"ProvisionedThroughput":{"ReadCapacityUnits":5,"WriteCapacityUnits":5}},{"IndexName":"username-index","KeySchema":[{"AttributeName":"username","KeyType":"HASH"}],"Projection":{"ProjectionType":"ALL"},"ProvisionedThroughput":{"ReadCapacityUnits":5,"WriteCapacityUnits":5}}]' \
  --provisioned-throughput ReadCapacityUnits=5,WriteCapacityUnits=5

# Sketches table
aws dynamodb create-table \
  --table-name p5agent-sketches \
  --attribute-definitions \
    AttributeName=sketch_id,AttributeType=S \
    AttributeName=user_id,AttributeType=S \
    AttributeName=created_at,AttributeType=S \
  --key-schema AttributeName=sketch_id,KeyType=HASH AttributeName=user_id,KeyType=RANGE \
  --global-secondary-indexes \
    '[{"IndexName":"user_id-index","KeySchema":[{"AttributeName":"user_id","KeyType":"HASH"},{"AttributeName":"created_at","KeyType":"RANGE"}],"Projection":{"ProjectionType":"ALL"},"ProvisionedThroughput":{"ReadCapacityUnits":5,"WriteCapacityUnits":5}}]' \
  --provisioned-throughput ReadCapacityUnits=5,WriteCapacityUnits=5
```

### Option B: DynamoDB Local (free, for development)

```bash
docker run -p 8000:8000 amazon/dynamodb-local
```

Then set in `.env`:
```
AWS_ENDPOINT_URL=http://localhost:8000
AWS_ACCESS_KEY_ID=local
AWS_SECRET_ACCESS_KEY=local
```

---

## Environment Variables

Copy `backend/.env.example` to `backend/.env`:

```env
# Anthropic
ANTHROPIC_API_KEY=sk-ant-...

# DynamoDB
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
DYNAMODB_USERS_TABLE=p5agent-users
DYNAMODB_SKETCHES_TABLE=p5agent-sketches

# Auth
JWT_SECRET=<random-secret>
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
│   │   │   └── loop.py          # AgentLoop (generate → render → evaluate → revise)
│   │   └── providers/
│   │       ├── code_generator.py
│   │       ├── evaluator.py
│   │       ├── image_search.py
│   │       └── renderer.py
│   ├── requirements.txt
│   └── .env.example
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
