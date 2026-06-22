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

# SQLC generates the typed DB layer (app/db_gen) at build time; it is not
# committed to the repo.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && curl -fsSL https://downloads.sqlc.dev/sqlc_1.27.0_linux_amd64.tar.gz \
       | tar -xz -C /usr/local/bin sqlc \
    && curl -fsSL -o /usr/local/bin/atlas https://release.ariga.io/atlas/atlas-linux-amd64-latest \
    && chmod +x /usr/local/bin/atlas \
    && rm -rf /var/lib/apt/lists/*

# Backend source, then generate the DB layer, then the built frontend.
COPY backend/ ./
RUN sqlc generate \
    && chmod +x docker-entrypoint.sh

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

# The entrypoint applies pending Atlas migrations (using the DATABASE_URL Railway
# injects at runtime) before exec'ing uvicorn, so schema changes self-apply on
# every deploy. Railway injects $PORT; defaults to 8000 for local runs.
CMD ["./docker-entrypoint.sh"]
