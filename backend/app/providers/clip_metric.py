"""
clip_metric.py — deterministic image-image similarity via ONNX CLIP (CPU).

In ``image_grounded`` mode the loop needs a *numeric* signal for how close the
render is to the target image. The LLM vision judge is non-deterministic (it
oscillates run-to-run and is the only similarity signal today), so this module
adds a deterministic score: it runs a CLIP ViT-B/32 *image encoder* (exported to
ONNX) on both the target and the render, then returns the cosine similarity
between the two embeddings.

Design notes:
  - ONNX Runtime CPU only — NO torch / diffusers (those live in
    ``requirements-ml.txt`` and are intentionally excluded from the deploy). The
    onnxruntime wheel is ~50 MB and the model ~340 MB; CPU inference is
    ~20 ms/image.
  - Lazy singleton load mirroring ``image_search.py``'s SD-Turbo pattern: the
    InferenceSession is built once per process on first use.
  - Graceful degradation: if onnxruntime or the model file is absent (or fails
    to load) every call returns ``None`` and the caller falls back to the LLM
    judge's score. The loop must NEVER crash because CLIP is unavailable.
  - The deterministic part is ONLY the numeric similarity. The LLM still
    produces the *textual* feedback ("move the sun upper-left"); CLIP does not.

Cosine rescaling: CLIP image embeddings live in a narrow cone, so even quite
different images score ~0.7-0.8 cosine and near-duplicates ~0.99. Raw cosine
would make ``error = 1 - sim`` tiny and converge instantly. We therefore apply a
documented affine rescale ``(cos - floor) / (1 - floor)`` (clamped to [0, 1])
with ``floor`` defaulting to 0.7, so the score spreads across [0, 1] and lines
up with the loop's ``ERROR_THRESHOLD``. Override the floor via ``CLIP_SIM_FLOOR``
(set it to 0 to expose the raw cosine).
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import io
import logging
import os
import threading
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

logger = logging.getLogger(__name__)

# Model weights are bundled into the image at build time (see Dockerfile) under
# app/models/, or downloaded there for local dev. Override with CLIP_ONNX_MODEL_PATH.
_MODELS_DIR = Path(__file__).resolve().parent.parent / "models"
_DEFAULT_MODEL_PATH = _MODELS_DIR / "clip-vit-b32-vision.onnx"
CLIP_ONNX_MODEL_PATH = Path(os.getenv("CLIP_ONNX_MODEL_PATH", str(_DEFAULT_MODEL_PATH)))

# CLIP ViT-B/32 preprocessing (openai/clip-vit-base-patch32 / CLIPImageProcessor):
# resize shortest edge to 224 (bicubic), center-crop 224, scale to [0,1], then
# normalize with these channel mean/std.
_TARGET_SIZE = 224
_MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
_STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)

# Affine rescale of raw cosine into a usable [0,1] band (see module docstring).
CLIP_SIM_FLOOR = float(os.getenv("CLIP_SIM_FLOOR", "0.7"))

# Lazy singletons. _load_failed latches so we log the unavailability once and
# then cheaply return None on every subsequent call.
_session: Any | None = None
_load_failed = False
_load_lock = threading.Lock()

# Module-level cache of the (normalised) target-image embedding. The target is
# identical across every iteration of a run, so we embed it once. Keyed by a
# hash of the data URL; bounded so distinct runs don't grow it unboundedly.
_target_cache: dict[str, np.ndarray] = {}
_TARGET_CACHE_MAX = 8


def _get_session() -> Any | None:
    """Return the lazily-loaded ONNX session, or None if CLIP is unavailable."""
    global _session, _load_failed
    if _session is not None:
        return _session
    if _load_failed:
        return None
    with _load_lock:
        if _session is not None:
            return _session
        if _load_failed:
            return None
        try:
            import onnxruntime as ort
        except Exception:
            logger.warning(
                "onnxruntime not installed; CLIP similarity metric disabled "
                "(falling back to the LLM vision judge's score)."
            )
            _load_failed = True
            return None
        if not CLIP_ONNX_MODEL_PATH.is_file():
            logger.warning(
                "CLIP ONNX model not found at %s; CLIP similarity metric disabled "
                "(falling back to the LLM vision judge's score).",
                CLIP_ONNX_MODEL_PATH,
            )
            _load_failed = True
            return None
        try:
            logger.info("Loading CLIP ONNX model from %s (first call only)...", CLIP_ONNX_MODEL_PATH)
            _session = ort.InferenceSession(
                str(CLIP_ONNX_MODEL_PATH), providers=["CPUExecutionProvider"]
            )
        except Exception:
            logger.exception("Failed to load CLIP ONNX model; metric disabled.")
            _load_failed = True
            return None
    return _session


def is_available() -> bool:
    """True when the ONNX CLIP metric can produce a deterministic score."""
    return _get_session() is not None


def _decode_data_url(data_url: str) -> Image.Image:
    """Decode a ``data:<mime>;base64,<...>`` URL into an RGB PIL image."""
    _, b64 = data_url.split(",", 1)
    raw = base64.b64decode(b64)
    return Image.open(io.BytesIO(raw)).convert("RGB")


def _preprocess(img: Image.Image) -> np.ndarray:
    """CLIP preprocess -> float32 NCHW tensor of shape (1, 3, 224, 224)."""
    img = img.convert("RGB")
    w, h = img.size
    if w <= h:
        nw, nh = _TARGET_SIZE, max(_TARGET_SIZE, round(h * _TARGET_SIZE / w))
    else:
        nw, nh = max(_TARGET_SIZE, round(w * _TARGET_SIZE / h)), _TARGET_SIZE
    img = img.resize((nw, nh), Image.BICUBIC)
    left = (nw - _TARGET_SIZE) // 2
    top = (nh - _TARGET_SIZE) // 2
    img = img.crop((left, top, left + _TARGET_SIZE, top + _TARGET_SIZE))
    arr = np.asarray(img, dtype=np.float32) / 255.0
    arr = (arr - _MEAN) / _STD
    arr = arr.transpose(2, 0, 1)[np.newaxis, ...]
    return np.ascontiguousarray(arr, dtype=np.float32)


def _embed(img: Image.Image) -> np.ndarray | None:
    """Return the L2-normalised CLIP image embedding, or None if unavailable."""
    session = _get_session()
    if session is None:
        return None
    try:
        out = session.run(["image_embeds"], {"pixel_values": _preprocess(img)})[0][0]
    except Exception:
        logger.exception("CLIP inference failed; falling back to LLM score.")
        return None
    norm = float(np.linalg.norm(out))
    if norm == 0.0:
        return None
    return (out / norm).astype(np.float32)


def _embed_target(target_data_url: str) -> np.ndarray | None:
    """Embed the target image, memoising it across a run's iterations."""
    key = hashlib.sha256(target_data_url.encode("utf-8")).hexdigest()
    cached = _target_cache.get(key)
    if cached is not None:
        return cached
    try:
        emb = _embed(_decode_data_url(target_data_url))
    except (ValueError, binascii.Error, OSError):
        logger.warning("Could not decode target image for CLIP metric.")
        return None
    if emb is None:
        return None
    if len(_target_cache) >= _TARGET_CACHE_MAX:
        _target_cache.clear()
    _target_cache[key] = emb
    return emb


def _rescale(cosine: float) -> float:
    """Map a raw cosine similarity into a usable [0,1] band (see docstring)."""
    floor = CLIP_SIM_FLOOR
    if floor <= 0.0:
        return max(0.0, min(1.0, cosine))
    scaled = (cosine - floor) / (1.0 - floor)
    return max(0.0, min(1.0, scaled))


def similarity(target_data_url: str, render_data_url: str) -> float | None:
    """Deterministic CLIP cosine similarity in [0,1] between target and render.

    Returns None (so the caller falls back to the LLM judge's score) when the
    metric is unavailable or either image can't be embedded. Identical inputs
    always yield the same score across runs/processes.
    """
    target_emb = _embed_target(target_data_url)
    if target_emb is None:
        return None
    try:
        render_emb = _embed(_decode_data_url(render_data_url))
    except (ValueError, binascii.Error, OSError):
        logger.warning("Could not decode render image for CLIP metric.")
        return None
    if render_emb is None:
        return None
    cosine = float(np.dot(target_emb, render_emb))
    return _rescale(cosine)
