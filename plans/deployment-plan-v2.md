# P5Agent: Revised Deployment & Migration Plan

Single-platform deployment on **Railway** with **Postgres**, **Atlas** migrations, and **SQLC** for type-safe database access.

---

## Architecture

```
Users ──> Railway Service (FastAPI + Playwright + static frontend)
              │
              ├── Railway Postgres (managed add-on)
              │
              └── Anthropic API (external, Claude LLM + Vision)
```

One service, one container, one domain. The Vite frontend is built at Docker build time and served as static files from FastAPI via `StaticFiles` middleware — no CORS needed, no second service.

---

## 1. Database Migration: DynamoDB → Postgres

### 1a. Schema (Atlas)

[Atlas](https://atlasgo.io/) manages the schema declaratively. You write the desired schema in SQL; Atlas diffs it against the live database and generates migration files.

**Install Atlas** (dev machine + CI):
```bash
curl -sSf https://atlasgo.sh | sh
```

**Desired schema** — `backend/db/schema.sql`:
```sql
CREATE TABLE users (
    user_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email         TEXT NOT NULL UNIQUE,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name  TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sketches (
    sketch_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    prompt           TEXT NOT NULL,
    mode             TEXT NOT NULL DEFAULT 'prompt_only',
    model            TEXT NOT NULL DEFAULT 'claude-haiku',
    token_usage      INTEGER NOT NULL DEFAULT 0,
    status           TEXT NOT NULL,             -- 'converged' | 'max_loops'
    error            REAL NOT NULL DEFAULT 1.0, -- perceptual error 0-1
    p5_code          TEXT NOT NULL,
    target_image_url TEXT,
    render_image_url TEXT,
    iterations       JSONB,                     -- array of {iteration, code, error, feedback}
    event_log        JSONB,                     -- full SSE event history
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_sketches_user_id_created ON sketches (user_id, created_at DESC);
```

Notes vs. current DynamoDB schema:
- `user_id` is now a proper FK on `sketches` with cascade delete (DynamoDB had no referential integrity)
- `email` and `username` get `UNIQUE` constraints instead of GSI lookups
- `iterations` and `event_log` stay as JSONB — they're variable-shape blobs, and this avoids a third table while still being queryable (`jsonb_array_length`, `@>` containment, etc.)
- `error` is `REAL` instead of string (DynamoDB forced `str(error)` to avoid float→Decimal issues)
- Proper `created_at DESC` index for paginated sketch listings (replaces the "fetch all then slice in Python" pattern)

**Generate initial migration:**
```bash
atlas migrate diff initial \
  --dir "file://backend/db/migrations" \
  --to "file://backend/db/schema.sql" \
  --dev-url "docker://postgres/16/dev"
```

**Apply to a live database:**
```bash
atlas migrate apply \
  --dir "file://backend/db/migrations" \
  --url "$DATABASE_URL"
```

**Future schema changes:** edit `schema.sql`, run `atlas migrate diff <name>`, commit the generated migration file, and `atlas migrate apply` in CI/CD.

### 1b. Queries (SQLC)

[SQLC](https://sqlc.dev/) compiles SQL queries into type-safe Python code. You write `.sql` files with named queries; SQLC generates Python dataclasses and async functions backed by `asyncpg`.

**`backend/sqlc.yaml`:**
```yaml
version: "2"
sql:
  - engine: "postgresql"
    queries: "db/queries/"
    schema: "db/schema.sql"
    gen:
      python:
        out: "app/db_gen"
        package: "db_gen"
        emit_async_querier: true
```

**`backend/db/queries/users.sql`:**
```sql
-- name: CreateUser :one
INSERT INTO users (email, username, password_hash, display_name)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: GetUserById :one
SELECT * FROM users WHERE user_id = $1;

-- name: GetUserByEmail :one
SELECT * FROM users WHERE email = $1;

-- name: GetUserByUsername :one
SELECT * FROM users WHERE username = $1;

-- name: UpdateUser :one
UPDATE users
SET display_name = coalesce(sqlc.narg('display_name'), display_name),
    email = coalesce(sqlc.narg('email'), email),
    updated_at = now()
WHERE user_id = $1
RETURNING *;
```

**`backend/db/queries/sketches.sql`:**
```sql
-- name: SaveSketch :one
INSERT INTO sketches (
    user_id, prompt, mode, model, token_usage, status,
    error, p5_code, target_image_url, render_image_url,
    iterations, event_log
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
RETURNING *;

-- name: GetSketchesByUser :many
SELECT * FROM sketches
WHERE user_id = $1
ORDER BY created_at DESC
LIMIT $2 OFFSET $3;

-- name: CountSketchesByUser :one
SELECT count(*) FROM sketches WHERE user_id = $1;

-- name: GetSketch :one
SELECT * FROM sketches
WHERE sketch_id = $1 AND user_id = $2;

-- name: DeleteSketch :exec
DELETE FROM sketches
WHERE sketch_id = $1 AND user_id = $2;
```

**Generate Python code:**
```bash
cd backend && sqlc generate
```

This produces `backend/app/db_gen/` with typed async query functions and dataclass models. The generated code depends on `asyncpg`.

### 1c. Application integration

Replace `db.py` with a thin wrapper around the SQLC-generated code:

```python
# backend/app/db.py (new)
import asyncpg
import os

_pool: asyncpg.Pool | None = None

async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(os.environ["DATABASE_URL"])
    return _pool
```

Route handlers call the generated query functions directly with a connection from the pool. Example diff for `auth_routes.py`:

```python
# Before (sync, DynamoDB):
user = get_user_by_email(req.email)

# After (async, SQLC-generated):
pool = await get_pool()
async with pool.acquire() as conn:
    user = await queries.get_user_by_email(conn, email=req.email)
```

**Async/sync boundary in `sse.py`:** The sketch save currently happens at the end of the `stream_events` async generator — already in async context, so `await queries.save_sketch(conn, ...)` works directly. No sync→async bridging needed.

### 1d. Migration effort

| Task | Estimate |
|------|----------|
| Write `schema.sql` + Atlas setup | ~1 hour |
| Write SQLC query files + `sqlc.yaml` | ~1 hour |
| Update `db.py`, `auth_routes.py`, `sketch_routes.py`, `sse.py` to use generated code | ~3-4 hours |
| Remove boto3/DynamoDB deps, `setup_dynamodb.py`, `docker-compose.yml` | ~30 min |
| Test all CRUD paths end-to-end | ~1-2 hours |
| **Total** | **~1-2 days** |

---

## 2. Dockerfile

### 2a. The ML dependency question

`requirements.txt` currently includes `torch`, `diffusers`, `transformers`, `accelerate` for the `ImageSearcher` (local SD-Turbo for image-grounded mode). These add **~5 GB** to the Docker image and ~2 GB RAM at runtime.

**Recommendation:** Split requirements into `requirements.txt` (core) and `requirements-ml.txt` (optional ML deps). For the initial deploy, skip the ML deps and disable `image_grounded` mode — users can still provide their own target images via upload. Add ML support later once you've validated the core deployment works and sized the instance appropriately.

### 2b. Playwright browser pool

Currently, `renderer.py` launches a full Chromium browser per render call. Each agent run does 5-15 renders = 5-15 browser cold starts.

**Fix before deploying:** Refactor to a persistent browser instance that starts once and reuses pages:

```python
# Conceptual change in renderer.py:
class Renderer:
    _browser = None

    @classmethod
    def _get_browser(cls):
        if cls._browser is None:
            pw = sync_playwright().start()
            cls._browser = pw.chromium.launch(args=["--no-sandbox"])
        return cls._browser

    def render(self, code: str, ...) -> RenderResult:
        browser = self._get_browser()
        page = browser.new_page(...)
        try:
            # ... render logic ...
        finally:
            page.close()  # close page, not browser
```

This reduces per-render overhead from ~1-2s (browser launch) to ~50ms (page creation).

### 2c. Production Dockerfile

```dockerfile
# ---- Build frontend ----
FROM node:20-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ .
ARG VITE_BACKEND_URL=""
RUN npm run build

# ---- Backend ----
FROM python:3.12-slim

# Playwright system deps (official method)
RUN apt-get update && \
    apt-get install -y --no-install-recommends curl && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Python deps
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Install Playwright + Chromium
RUN python -m playwright install --with-deps chromium

# Backend source
COPY backend/ .

# Frontend static build
COPY --from=frontend-build /app/frontend/dist ./static

EXPOSE 8000

# Health check for Railway
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD curl -f http://localhost:8000/api/health || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
```

Key differences from the original plan's Dockerfile:
- **Multi-stage build** — frontend built in a Node stage, only the `dist/` output is copied into the final image
- **`playwright install --with-deps`** — the official way to install system dependencies, instead of a hand-picked `apt-get` list
- **Health check** — Railway uses this for zero-downtime deploys
- **No ML deps** — deferred to keep the image lean (~1.5 GB vs ~6+ GB)
- **`VITE_BACKEND_URL=""`** — empty because the frontend talks to the same origin (no CORS)

### 2d. Serve frontend from FastAPI

Add to `main.py`:
```python
from fastapi.staticfiles import StaticFiles
from pathlib import Path

static_dir = Path(__file__).parent.parent / "static"
if static_dir.is_dir():
    # Serve frontend SPA — must be AFTER API routes
    app.mount("/", StaticFiles(directory=str(static_dir), html=True), name="static")
```

Benefits:
- Same domain for API and frontend = no CORS config
- Single Railway service = simpler, cheaper
- SPA routing works via `html=True` (serves `index.html` for unknown paths)

---

## 3. Railway Deployment

### 3a. Services

| Service | Type | Notes |
|---------|------|-------|
| **p5agent** | Web service (Docker) | FastAPI + Playwright + static frontend |
| **postgres** | Railway add-on | Managed Postgres 16, auto-backups |

That's it. Two things in the Railway dashboard.

### 3b. Environment variables

| Variable | Value | Notes |
|----------|-------|-------|
| `DATABASE_URL` | Auto-injected by Railway Postgres | `postgresql://...` |
| `ANTHROPIC_API_KEY` | Your key | Required for LLM calls |
| `JWT_SECRET` | Strong random string | `openssl rand -hex 32` |
| `PORT` | `8000` | Railway injects this; uvicorn should read it |

Removed vs. current setup:
- No `AWS_ENDPOINT_URL`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
- No `DYNAMODB_*_TABLE` vars
- No `VITE_BACKEND_URL` (same-origin)

### 3c. Resource sizing

Playwright + Chromium is the main memory consumer (~200 MB per browser page).

| Plan | RAM | CPU | Cost | Verdict |
|------|-----|-----|------|---------|
| Hobby | 512 MB | Shared | $5/mo | Too small — Chromium alone needs ~200 MB, plus FastAPI + asyncpg |
| Pro (2 GB) | 2 GB | 2 vCPU | ~$15-25/mo | **Minimum viable** — handles 1-2 concurrent agent runs |
| Pro (4 GB) | 4 GB | 4 vCPU | ~$30-50/mo | Comfortable — handles 3-5 concurrent runs |

**Start with Pro 2 GB**, scale up if you see OOM kills in Railway's metrics.

### 3d. Deploy steps

1. Create a Railway project, add a Postgres add-on
2. Connect the GitHub repo, set root directory to `/` (Dockerfile is at repo root)
3. Set env vars (`ANTHROPIC_API_KEY`, `JWT_SECRET`)
4. Railway auto-deploys on push to `main`
5. Run Atlas migration against `DATABASE_URL` (one-time, then in CI)
6. Verify: `https://<your-app>.up.railway.app/api/health`

---

## 4. CI/CD (GitHub Actions)

```yaml
# .github/workflows/ci.yml
name: CI

on:
  push:
    branches: [main]
  pull_request:

jobs:
  frontend:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: cd frontend && npm ci
      - run: cd frontend && npx tsc -b        # typecheck
      - run: cd frontend && npm run build      # build

  backend:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: { python-version: "3.12" }
      - run: pip install -r backend/requirements.txt
      - run: pip install ruff
      - run: cd backend && ruff check .        # lint

  migrate:
    if: github.ref == 'refs/heads/main'
    needs: [frontend, backend]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ariga/setup-atlas@v0
      - run: atlas migrate apply --dir file://backend/db/migrations --url "$DATABASE_URL"
        env:
          DATABASE_URL: ${{ secrets.DATABASE_URL }}
```

**CD:** Railway's GitHub integration auto-deploys on push to `main` (reads the Dockerfile). No custom deploy action needed.

**Atlas in CI:** The `migrate` job runs after lint/build pass and only on `main`. This ensures schema changes are applied automatically on merge.

---

## 5. Implementation Roadmap

### Phase 1: Database migration (~1-2 days)
1. Write `backend/db/schema.sql`
2. Set up `backend/sqlc.yaml` and query files in `backend/db/queries/`
3. Run `sqlc generate`, update `db.py`, routes, and `sse.py`
4. Set up Atlas, generate initial migration
5. Test locally against a Postgres container
6. Remove DynamoDB deps (`boto3`, `docker-compose.yml`, `setup_dynamodb.py`)

### Phase 2: Playwright browser pool (~2-3 hours)
1. Refactor `renderer.py` to reuse a persistent browser instance
2. Verify renders still work correctly (static + animated)

### Phase 3: Dockerize + deploy (~3-4 hours)
1. Split `requirements.txt` (core vs ML)
2. Write production Dockerfile (multi-stage)
3. Add `StaticFiles` mount to `main.py`, make CORS origins configurable
4. Create Railway project + Postgres add-on
5. Set env vars, deploy, run initial Atlas migration
6. Smoke test: register, login, run a sketch, check dashboard

### Phase 4: CI/CD (~1 hour)
1. Add `.github/workflows/ci.yml` (typecheck + build + lint + Atlas migrate)
2. Verify auto-deploys on push to `main` via Railway GitHub integration

### Phase 5 (future): ML features
1. Add `requirements-ml.txt` with torch/diffusers/transformers/accelerate
2. Size up the Railway instance (4+ GB RAM)
3. Re-enable `image_grounded` mode with local SD-Turbo

---

## Decision Summary

| Decision | Choice | Rationale |
|----------|--------|-----------|
| **Platform** | Railway (everything) | Single vendor, Docker-based, supports Playwright + SSE + long-lived processes |
| **Database** | Railway Postgres add-on | Managed, same dashboard, proper relational model |
| **Schema migrations** | Atlas | Declarative SQL schema, auto-diff migrations, CI-friendly |
| **DB access layer** | SQLC (Python codegen → asyncpg) | Type-safe, no ORM, explicit SQL, async-native |
| **Frontend hosting** | Same container (StaticFiles) | No CORS, single service, simpler |
| **ML deps (torch etc.)** | Deferred | Keep initial image lean; add when needed |
| **CI/CD** | GitHub Actions (CI) + Railway auto-deploy (CD) | Minimal config, Atlas migrations in CI |
