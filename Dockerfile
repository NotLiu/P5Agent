# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Stage 1 — build the React/Vite frontend.
# VITE_BACKEND_URL is left empty so the bundle calls the API same-origin
# (/api/...), since the backend serves the SPA in this single-container deploy.
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS frontend
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ENV VITE_BACKEND_URL=""
RUN npm run build

# ---------------------------------------------------------------------------
# Stage 2 — Python backend runtime (FastAPI + Playwright/Chromium).
# ---------------------------------------------------------------------------
FROM python:3.12-slim-bookworm AS backend

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    FRONTEND_DIST=/app/frontend/dist

WORKDIR /app/backend

# Install Python deps first for better layer caching.
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Install Chromium and its OS dependencies for headless rendering.
RUN playwright install --with-deps chromium

# Backend source and the built frontend.
COPY backend/ ./
COPY --from=frontend /frontend/dist /app/frontend/dist

EXPOSE 8000

# Railway injects $PORT; default to 8000 for local runs. Shell form so $PORT expands.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
