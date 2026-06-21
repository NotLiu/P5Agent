# P5Agent: Cloud Migration, Deployment & CI/CD Plan

## Current Architecture Summary

| Layer | Tech | Notes |
|-------|------|-------|
| **Frontend** | React + Vite + Tailwind | Static SPA, talks to backend via `VITE_BACKEND_URL` (default `localhost:8000`) |
| **Backend** | FastAPI (Python 3.12, Uvicorn) | Stateful: SSE streaming, in-memory session registry (`agent/session.py`), sync Playwright rendering in worker threads |
| **Database** | DynamoDB Local (Docker) | 2 tables: `p5agent-users` (auth), `p5agent-sketches` (history). Uses `boto3` with GSIs for email/username/user_id lookups |
| **External APIs** | Anthropic Claude (LLM + Vision) | Called from `code_generator.py` and `evaluator.py` |
| **Renderer** | Playwright Chromium (headless) | Launches a **full browser per render** (`sync_playwright`) — this is the biggest deployment constraint |

### Key Deployment Constraints

1. **Playwright requires a server with headless Chromium** — can't run on serverless/edge (Lambda, Vercel Functions, Cloudflare Workers).
2. **SSE streaming with long-lived connections** — the agent loop runs 5-15 iterations, each with LLM + render calls. A single `/api/run` request can stay open for 30-120+ seconds.
3. **In-memory session state** — pause/resume/message endpoints look up sessions in a dict. This means single-instance or sticky sessions (no horizontal scaling without refactoring session storage).

---

## 1. Database: DynamoDB (AWS) vs Supabase (Postgres)

### Option A: AWS DynamoDB (cloud)

**What changes:** Almost nothing — swap the DynamoDB Local endpoint for the real AWS endpoint, remove `AWS_ENDPOINT_URL`, use real IAM credentials.

| Pros | Cons |
|------|------|
| Zero code changes to `db.py` — same boto3 API, same table schemas | Pay-per-request pricing can get expensive if sketch data is large (event_log, iterations with code snapshots) |
| Already battle-tested with your local setup | DynamoDB's query model is rigid — if you ever want complex queries (search sketches by prompt text, analytics), you'll hit walls |
| Fully managed, auto-scaling | Need to manage AWS IAM credentials in your deployment |
| Free tier: 25 GB storage, 25 WCU/RCU | The `_sanitize_for_dynamo` float→Decimal dance is annoying and error-prone |

**Migration effort:** ~1 hour. Run `setup_dynamodb.py` without `--local`, set real AWS creds.

### Option B: Supabase (Postgres)

**What changes:** Rewrite `db.py` (~194 lines) to use Supabase's Python client or raw `asyncpg`/`sqlalchemy`. Replace boto3 calls with SQL.

| Pros | Cons |
|------|------|
| Relational model — natural for users/sketches with foreign keys, easy to add complex queries later | Requires rewriting all of `db.py` + `setup_dynamodb.py` (~300 lines) |
| Supabase gives you auth out of the box (could replace your custom JWT/bcrypt auth) | Your current auth (`auth.py`, `auth_routes.py`) would need rethinking if you adopt Supabase Auth |
| Built-in REST API, real-time subscriptions, storage (for images) | Another vendor dependency |
| Generous free tier (500 MB DB, 1 GB storage, 50K monthly active users) | Slightly higher latency than DynamoDB for simple key-value lookups |
| Full-text search on prompts, SQL analytics on sketches | Need to learn Supabase-specific patterns |

**Migration effort:** ~1-2 days. New schema, rewrite `db.py`, update `setup_dynamodb.py` → `setup_db.py`, test all CRUD paths.

### Recommendation

**Start with DynamoDB cloud** — it's the lowest-risk path since your code already works with it. You can always migrate to Supabase later if you need richer queries or want to consolidate auth. If you plan to eventually replace your custom auth with Supabase Auth, then go Supabase from the start to avoid migrating twice.

---

## 2. Deployment Platform

The Playwright renderer is the deciding factor. Here's how each option stacks up:

### Option A: Vercel

| Component | Feasible? | Notes |
|-----------|-----------|-------|
| Frontend | Yes | Vercel is excellent for Vite/React SPAs |
| Backend | **No** | Vercel Functions have a 10s default / 300s max timeout (Pro plan). They run on AWS Lambda — no persistent Chromium process, no long-lived SSE, no in-memory sessions. Even with Vercel's streaming support, the Playwright requirement is a dealbreaker. |

**Verdict:** Frontend-only on Vercel. Backend needs a real server.

### Option B: Railway

| Component | Feasible? | Notes |
|-----------|-----------|-------|
| Frontend | Yes | Can serve the Vite build or just use Vercel for the frontend |
| Backend | **Yes** | Docker-based, persistent processes, no timeout limits, supports SSE. Can install Playwright/Chromium in the container. |
| DynamoDB Local | Possible | Can run as a separate Railway service, but better to just use AWS DynamoDB cloud |

**Pricing:** Hobby plan $5/mo (includes $5 credit), Pro plan $20/mo. Usage-based after credits.

### Option C: Fly.io

| Component | Feasible? | Notes |
|-----------|-----------|-------|
| Frontend | Yes | |
| Backend | **Yes** | Full VM-style deployment, great for long-running processes. Docker-based. Good for Playwright. |

**Pricing:** Free tier includes 3 shared VMs. Pay-as-you-go after.

### Option D: AWS (EC2 / ECS / App Runner)

| Component | Feasible? | Notes |
|-----------|-----------|-------|
| Everything | **Yes** | Full control. ECS Fargate with a Docker container is the most "production" approach. |

**Pricing:** More expensive, more operational overhead. Overkill for a project this size unless you're already invested in AWS (which you are, with DynamoDB).

### Recommended Architecture

```
                    ┌─────────────────┐
    Users ────────> │  Vercel (CDN)   │ ── frontend SPA
                    │  (free tier)    │
                    └────────┬────────┘
                             │ VITE_BACKEND_URL
                             v
                    ┌─────────────────┐
                    │  Railway / Fly  │ ── backend (FastAPI + Playwright)
                    │  (Docker)       │
                    └────────┬────────┘
                             │
                    ┌────────┴────────┐
                    │  AWS DynamoDB   │ ── cloud tables
                    │  (or Supabase)  │
                    └─────────────────┘
```

**Why this split:**
- **Vercel for frontend** — free, instant deploys, global CDN, perfect for SPAs. You get preview deploys on every PR for free.
- **Railway for backend** — simplest Docker deployment that supports Playwright + SSE + long-running processes. `railway up` and you're done. Fly.io is also good but slightly more config.
- **AWS DynamoDB cloud** (or Supabase) for persistence.

---

## 3. CI/CD Pipeline

### GitHub Actions (recommended — already on GitHub)

```
Trigger: push to main, PR opened/updated

┌─────────────────────────────────────────────────────┐
│  CI (runs on every PR + push to main)               │
│                                                     │
│  1. Checkout                                        │
│  2. Frontend:                                       │
│     - npm install                                   │
│     - npx tsc -b          (typecheck)               │
│     - npm run build       (build)                   │
│  3. Backend:                                        │
│     - pip install -r requirements.txt               │
│     - (future: pytest, ruff lint)                   │
│                                                     │
│  On PR: Vercel auto-deploys preview (built-in)      │
└──────────────────────┬──────────────────────────────┘
                       │ merge to main
                       v
┌─────────────────────────────────────────────────────┐
│  CD (runs on push to main only)                     │
│                                                     │
│  1. Vercel auto-deploys frontend (built-in)         │
│  2. Railway auto-deploys backend (built-in via      │
│     GitHub integration — no custom action needed)   │
│                                                     │
│  OR (if you want explicit control):                 │
│  2. Build Docker image                              │
│  3. Push to Railway / Fly via CLI in GitHub Action   │
└─────────────────────────────────────────────────────┘
```

### What you get for free (no custom CI/CD code):
- **Vercel:** Connect your GitHub repo → auto-deploys frontend on every push to `main`, preview deploys on every PR. Zero config.
- **Railway:** Connect your GitHub repo → auto-deploys the backend service on every push to `main`. Reads `Dockerfile` from the repo.

### What you'd add via GitHub Actions:
- **Typecheck + build validation** on PRs (catch errors before merge)
- **Backend linting/tests** (when you add them)
- Optional: **Playwright install + smoke test** in CI

---

## 4. Implementation Roadmap

### Phase 1: Frontend Deployment (Vercel) — ~30 min
1. Connect repo to Vercel, set root directory to `frontend/`
2. Set `VITE_BACKEND_URL` env var to point to the backend (temporarily `localhost`, then Railway URL)
3. Verify build + deploy

### Phase 2: Backend Deployment (Railway) — ~2 hours
1. Write a `Dockerfile` for the backend (Python 3.12 + Playwright + Chromium)
2. Add `CORS` origins for the Vercel domain
3. Deploy to Railway, set env vars (`ANTHROPIC_API_KEY`, AWS creds, `JWT_SECRET`)
4. Update Vercel's `VITE_BACKEND_URL` to the Railway URL

### Phase 3: Database Migration (DynamoDB Cloud) — ~1 hour
1. Create tables in AWS DynamoDB (run `setup_dynamodb.py` without `--local`)
2. Set real AWS credentials in Railway env vars
3. Remove `AWS_ENDPOINT_URL` (so it hits real DynamoDB)
4. Test all CRUD operations

### Phase 4: CI/CD Pipeline (GitHub Actions) — ~1 hour
1. Add `.github/workflows/ci.yml` — typecheck + build on every PR
2. Vercel + Railway GitHub integrations handle CD automatically
3. (Optional) Add backend lint/test steps as you build them out

### Phase 5 (Optional): Supabase Migration — ~1-2 days
Only if you want richer queries, built-in auth, or image storage. Can be done later.

---

## 5. Backend Dockerfile (Draft)

This is what the Railway/Fly deployment would use:

```dockerfile
FROM python:3.12-slim

# Install Playwright system deps
RUN apt-get update && apt-get install -y --no-install-recommends \
    libnss3 libatk-bridge2.0-0 libdrm2 libxcomposite1 libxdamage1 \
    libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2 \
    libxshmfence1 fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN python -m playwright install chromium

COPY . .

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
```

---

## Decision Summary

| Decision | Recommended | Alternative |
|----------|-------------|-------------|
| **Database** | AWS DynamoDB (cloud) — zero code changes | Supabase — more features, requires rewrite |
| **Frontend hosting** | Vercel (free, CDN, preview deploys) | Railway/Fly (if you want everything in one place) |
| **Backend hosting** | Railway (simplest Docker deploy) | Fly.io (more control), AWS ECS (most "production") |
| **CI/CD** | Vercel + Railway GitHub integrations (auto) + GitHub Actions (typecheck/lint) | All-in-one GitHub Actions if you prefer explicit control |
