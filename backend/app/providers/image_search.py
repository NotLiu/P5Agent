"""
image_search.py — Fetch a reference image from the web via DuckDuckGo image search.

Used in image_grounded mode: the prompt is searched, the first suitable result is
downloaded, resized to the canvas dimensions, and returned as a PNG data URL.
No API key required.
"""

from __future__ import annotations

import base64
import io
import logging

import requests
from ddgs import DDGS
from PIL import Image

from ..config import CANVAS_SIZE

logger = logging.getLogger(__name__)

_STYLE_SUFFIX = " simple illustration flat geometric bold colors"


class ImageSearcher:
    def __init__(self, canvas_size: int = CANVAS_SIZE, max_results: int = 5) -> None:
        self.canvas_size = canvas_size
        self.max_results = max_results

    def search(self, prompt: str) -> str | None:
        """Search for an image matching `prompt` and return it as a PNG data URL."""
        query = prompt + _STYLE_SUFFIX
        try:
            with DDGS() as ddgs:
                results = list(ddgs.images(query, max_results=self.max_results))
        except Exception:
            logger.exception("Image search failed")
            return None

        for result in results:
            url = result.get("image")
            if not url:
                continue
            data_url = self._download_and_resize(url)
            if data_url:
                return data_url

        logger.warning("No usable image found for query: %s", query)
        return None

    def _download_and_resize(self, url: str) -> str | None:
        """Download an image URL, resize to canvas size, return as data URL."""
        try:
            resp = requests.get(url, timeout=10, headers={"User-Agent": "P5Agent/1.0"})
            resp.raise_for_status()
            img = Image.open(io.BytesIO(resp.content)).convert("RGB")
            img = img.resize((self.canvas_size, self.canvas_size), Image.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            return f"data:image/png;base64,{b64}"
        except Exception:
            logger.debug("Failed to download/resize %s", url, exc_info=True)
            return None
