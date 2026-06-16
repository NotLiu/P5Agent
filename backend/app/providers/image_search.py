"""
image_search.py — Generate a reference/target image from the prompt using a local
Stable Diffusion Turbo model (no API key, no GPU required).

Used in image_grounded mode: the prompt is passed to SD-Turbo which generates a
512x512 target image in ~3s on CPU. The result is returned as a PNG data URL.
"""

from __future__ import annotations

import base64
import io
import logging

import torch
from diffusers import AutoPipelineForText2Image
from PIL import Image

from ..config import CANVAS_SIZE

logger = logging.getLogger(__name__)

# Lazy-loaded singleton so the model is only loaded once.
_pipe: AutoPipelineForText2Image | None = None


def _get_pipe() -> AutoPipelineForText2Image:
    global _pipe
    if _pipe is None:
        logger.info("Loading SD-Turbo model (first call only)...")
        _pipe = AutoPipelineForText2Image.from_pretrained(
            "stabilityai/sd-turbo",
            torch_dtype=torch.float32,
        )
    return _pipe


class ImageSearcher:
    """Generates a target image from the prompt using local SD-Turbo."""

    def __init__(self, canvas_size: int = CANVAS_SIZE) -> None:
        self.canvas_size = canvas_size

    def search(self, prompt: str) -> str | None:
        """Generate an image matching `prompt` and return it as a PNG data URL."""
        try:
            pipe = _get_pipe()
            result = pipe(
                prompt,
                num_inference_steps=1,
                guidance_scale=0.0,
                width=self.canvas_size,
                height=self.canvas_size,
            )
            image: Image.Image = result.images[0]

            buf = io.BytesIO()
            image.save(buf, format="PNG")
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            return f"data:image/png;base64,{b64}"
        except Exception:
            logger.exception("Local image generation failed")
            return None
