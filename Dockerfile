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
# COMMIT_SHA bakes the git revision into the UI. Passed by CI via
# `docker build --build-arg COMMIT_SHA=...` or by Railway when COMMIT_SHA
# is set as a service variable. Falls back to "dev" for local builds.
ARG COMMIT_SHA=dev
ENV VITE_BACKEND_URL="" \
    VITE_COMMIT_SHA=${COMMIT_SHA}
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

# SQLC generates the typed DB layer (app/db_gen) at build time; it is not
# committed to the repo.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && curl -fsSL https://downloads.sqlc.dev/sqlc_1.27.0_linux_amd64.tar.gz \
       | tar -xz -C /usr/local/bin sqlc \
    && rm -rf /var/lib/apt/lists/*

# Backend source, then generate the DB layer, then the built frontend.
COPY backend/ ./
RUN sqlc generate

# Bundle the CLIP ViT-B/32 ONNX image encoder (~340 MB) used by the
# deterministic image_grounded similarity metric (app/providers/clip_metric.py).
# Fetched at build time so there is NO runtime download on Railway's ephemeral
# filesystem; onnxruntime (CPU) is already installed from requirements.txt. This
# is intentionally NOT the heavy torch/diffusers stack (requirements-ml.txt).
ARG CLIP_ONNX_URL=https://huggingface.co/Qdrant/clip-ViT-B-32-vision/resolve/main/model.onnx
RUN mkdir -p app/models \
    && curl -fsSL "$CLIP_ONNX_URL" -o app/models/clip-vit-b32-vision.onnx

COPY --from=frontend /frontend/dist /app/frontend/dist

EXPOSE 8000

# Railway injects $PORT; default to 8000 for local runs. Shell form so $PORT expands.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
