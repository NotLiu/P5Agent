# AGENTS.md — P5Agent

Guidance for agents working in this repo. **On every new dev session, bring up the full
dev stack before doing anything else** (see "Dev Server Startup" below). The same procedure
is captured in the org playbook **`!p5agent_start`** ("P5Agent Dev Server Startup") — this
file is the source of truth; keep the two in sync.

## What this project is

P5Agent turns natural-language prompts into **p5.js sketches** using Claude. It iteratively
generates → renders (headless Chromium) → evaluates (Claude vision) → revises code until the
render matches the prompt.

| Layer | Stack |
|-------|-------|
| Frontend | React + Vite + TypeScript + Tailwind (`frontend/`, dev on `:5173`) |
| Backend | Python + FastAPI + Uvicorn (`backend/`, dev on `:8000`) |
| Database | PostgreSQL — typed async access via **SQLC** (`backend/app/db_gen/`, gitignored/generated), schema/migrations via **Atlas** (`backend/db/`) |
| Auth | JWT (bcrypt + python-jose) |
| LLM | Anthropic Claude (code gen + vision evaluation) |
| Rendering | Playwright (headless Chromium) |
| Deploy | Single Docker container on Railway + managed Postgres add-on |

The backend (`backend/`) and frontend (`frontend/`) are the canonical components.
`agent-lab/` is a throwaway learning prototype — ignore it for dev/setup work.

## Prerequisites (usually preinstalled by the environment blueprint)

- Node.js 22+, Python 3.12+, Docker
- `sqlc` 1.27.0 (preinstalled), `atlas` CLI (install if missing — see step 4)
- A real **`ANTHROPIC_API_KEY`** (prompt the user if missing — see step 2)

## Dev Server Startup

Run these from the repo root. Steps are idempotent — safe to re-run on an already-set-up box.

### 1. Start Postgres (container)

Default `backend/.env` expects Postgres on host port **5433**.

```bash
# Reuse the container if it already exists
if [ "$(docker ps -q -f name=p5agent-postgres)" ]; then
  echo "postgres already running"
elif [ "$(docker ps -aq -f name=p5agent-postgres)" ]; then
  docker start p5agent-postgres
else
  docker run -d --name p5agent-postgres \
    -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=p5agent \
    -p 5433:5432 postgres:16
fi
docker exec p5agent-postgres pg_isready -U postgres   # wait until "accepting connections"
```

### 2. Backend env + ANTHROPIC_API_KEY (prompt for the secret)

```bash
cd backend
[ -f .env ] || cp .env.example .env
```

`backend/.env` must have (compare to `backend/.env.example`):
- `ANTHROPIC_API_KEY` — **must be a real key**, not the placeholder `sk-ant-your-key-here`.
- `DATABASE_URL=postgresql://postgres:postgres@localhost:5433/p5agent`
- `JWT_SECRET` — any non-empty string for local dev (e.g. `dev-local-secret-$(openssl rand -hex 8)`)
- `JWT_EXPIRY_HOURS=72`
- `CORS_ORIGINS` (optional, dev only): `http://localhost:5173,http://127.0.0.1:5173`

There are **no** AWS/DynamoDB variables (`AWS_*`, `DYNAMODB_*` are gone — backend is Postgres-only).

**If `ANTHROPIC_API_KEY` is missing or still the placeholder**, prompt the user for it with
`request_secret` (`secret_name="ANTHROPIC_API_KEY"`, `type="plain"`, `should_save=true`,
`save_scope="repo"`) so it persists across future sessions, then write it into `backend/.env`.
**Do not start the backend until a real key is set.** If the secret is already injected as an
env var, copy it in:

```bash
sed -i "s|^ANTHROPIC_API_KEY=.*|ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY}|" .env
```

### 3. Install backend deps

```bash
cd backend && pip install -r requirements.txt
```

### 4. Generate the SQLC DB layer (required — gitignored)

`backend/app/db_gen/` must be generated before the backend can import.

```bash
# Install sqlc 1.27.0 if missing (Linux amd64):
command -v sqlc >/dev/null || curl -fsSL https://downloads.sqlc.dev/sqlc_1.27.0_linux_amd64.tar.gz | sudo tar -xz -C /usr/local/bin sqlc
cd backend && sqlc generate
```

### 5. Apply DB migrations (Atlas)

```bash
# Install atlas if missing. NOTE: the `curl https://atlasgo.sh | sh` installer can hang
# in headless sessions — prefer the direct binary download:
command -v atlas >/dev/null || { curl -fsSL -o /tmp/atlas https://release.ariga.io/atlas/atlas-linux-amd64-latest && chmod +x /tmp/atlas && sudo mv /tmp/atlas /usr/local/bin/atlas; }

cd backend
set -a; . ./.env; set +a   # load DATABASE_URL
# IMPORTANT: append ?sslmode=disable for local Postgres, otherwise atlas errors with
# "SSL is not enabled on the server". Do NOT add this to DATABASE_URL in .env (asyncpg
# does not need it) — only pass it to atlas here.
atlas migrate apply --dir "file://db/migrations" --url "${DATABASE_URL}?sslmode=disable"
```

Idempotent — already-applied migrations are skipped. Creates the `users` and `sketches` tables.

### 6. Install Playwright Chromium

```bash
cd backend && playwright install chromium
```

### 7. Install frontend deps

```bash
cd frontend && npm install
```

### 8. Start backend (background)

```bash
cd backend && uvicorn app.main:app --reload --port 8000
```

### 9. Start frontend (separate background shell)

```bash
cd frontend && npm run dev   # http://localhost:5173
```

### 10. Verify the full stack

```bash
curl -s http://localhost:8000/api/health                 # -> {"ok": true}
# Registration smoke test (200 with token, or 409 if user exists — both are fine):
curl -s -X POST http://localhost:8000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"healthcheck@test.com","username":"healthcheck","password":"test123"}'
```

Then confirm the frontend loads at `http://localhost:5173`. Report all service statuses to the user.

## Lint / typecheck / build

```bash
(cd backend && ruff check .)        # backend lint
(cd frontend && npx tsc -b)         # frontend typecheck
(cd frontend && npm run build)      # frontend build (tsc -b && vite build)
```

Run lint + typecheck before opening a PR. CI (`.github/workflows/ci.yml`) runs ruff, `sqlc generate`,
`atlas migrate validate`, and the frontend build on every push.

## Changing the DB schema

```bash
cd backend
# 1. edit db/schema.sql
atlas migrate diff <name> --dir "file://db/migrations" --to "file://db/schema.sql" \
  --dev-url "docker://postgres/16/dev"
# 2. commit the generated migration, then re-run `sqlc generate` if queries changed
```

## Notes / gotchas

- **Never commit `backend/.env`** (gitignored) or any real `ANTHROPIC_API_KEY`/`JWT_SECRET`.
- `backend/app/db_gen/` is gitignored and generated — never edit it by hand; re-run `sqlc generate`.
- Production (Railway): the Dockerfile builds the Vite frontend, runs `sqlc generate`, installs
  Chromium, and serves the SPA same-origin from FastAPI. Railway injects `DATABASE_URL` and `PORT`;
  set `ANTHROPIC_API_KEY` and `JWT_SECRET` in the Railway dashboard. Run
  `atlas migrate apply --url "$DATABASE_URL"` against the Railway DB after schema changes.
