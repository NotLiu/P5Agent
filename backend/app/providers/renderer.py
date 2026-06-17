"""
renderer.py

The "environment" for the visual agent: it runs the model's p5.js code in a real
headless browser, lets the sketch draw, screenshots the canvas, and returns the
image as a data URL (plus any runtime errors the sketch threw).

Supports two output modes:
  - Static sketches (no draw() loop): single JPEG screenshot
  - Animated sketches (has draw() loop): animated GIF (multiple frames)

Uses Playwright's SYNC API. That's fine because the whole agent loop runs in a
worker thread (see app/sse.py), not on the async event loop.

One-time setup after `pip install -r requirements.txt`:
    playwright install chromium
"""

from __future__ import annotations

import base64
import io
import re
from dataclasses import dataclass, field
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

from ..config import CANVAS_SIZE

_TEMPLATE = (Path(__file__).resolve().parent.parent / "templates" / "sketch.html").read_text(
    encoding="utf-8"
)

# Regex patterns to detect a draw() function definition in p5.js code
_DRAW_PATTERNS = re.compile(
    r"""
      (?:function\s+draw\s*\()    # function draw(
    | (?:(?:let|const|var)\s+)?    # optional let/const/var
      draw\s*=\s*                  # draw =
      (?:function\s*\(|\(.*?\)\s*=>)  # function( or ()=>
    """,
    re.VERBOSE,
)

# GIF capture settings
_GIF_FRAME_COUNT = 20
_GIF_FRAME_INTERVAL_MS = 100
_GIF_MAX_SIZE = 256
_JPEG_QUALITY = 85


def _has_draw_function(code: str) -> bool:
    """Check if the p5.js code defines a draw() function (heuristic)."""
    return _DRAW_PATTERNS.search(code) is not None


@dataclass
class RenderResult:
    """What the environment observed after running the sketch."""

    image_data_url: str | None  # data URL of the canvas, or None if nothing rendered
    errors: list[str] = field(default_factory=list)
    is_animated: bool = False

    @property
    def ok(self) -> bool:
        return self.image_data_url is not None and not self.errors


class Renderer:
    def __init__(self, canvas_size: int = CANVAS_SIZE, settle_ms: int = 600) -> None:
        self.canvas_size = canvas_size
        self.settle_ms = settle_ms

    def render(self, code: str, capture_animation: bool = True) -> RenderResult:
        """Run `code` as a p5.js sketch and return an image.

        Static sketches produce a JPEG; animated sketches produce an animated GIF
        (when *capture_animation* is True, otherwise animated sketches also get a
        single JPEG for speed).
        """
        html = _TEMPLATE.replace("/* __SKETCH__ */", code)
        has_draw = _has_draw_function(code)

        with sync_playwright() as p:
            browser = p.chromium.launch(args=["--no-sandbox"])
            page = browser.new_page(viewport={"width": self.canvas_size, "height": self.canvas_size})
            try:
                page.set_content(html, wait_until="networkidle")
                try:
                    page.wait_for_function("window.__ready === true", timeout=5000)
                except Exception:
                    pass
                page.wait_for_timeout(self.settle_ms)

                errors: list[str] = page.evaluate("window.__errors || []")

                canvas = page.query_selector("canvas")
                if canvas is None:
                    errors = errors or ["No <canvas> was created -- did setup() call createCanvas()?"]
                    return RenderResult(image_data_url=None, errors=errors)

                animated = False
                if has_draw and capture_animation:
                    animated = self._detect_animation(page)

                if animated:
                    return self._capture_gif(page, canvas, errors)
                else:
                    return self._capture_jpeg(canvas, errors)
            finally:
                browser.close()

    @staticmethod
    def _detect_animation(page) -> bool:  # type: ignore[no-untyped-def]
        """Compare two canvas snapshots ~200ms apart to detect pixel changes."""
        js = """
        () => {
            const c = document.querySelector('canvas');
            if (!c) return false;
            const snap1 = c.toDataURL('image/png');
            return new Promise(resolve => {
                setTimeout(() => {
                    const snap2 = c.toDataURL('image/png');
                    resolve(snap1 !== snap2);
                }, 200);
            });
        }
        """
        try:
            return bool(page.evaluate(js))
        except Exception:
            return False

    def _capture_jpeg(self, canvas, errors: list[str]) -> RenderResult:  # type: ignore[no-untyped-def]
        """Screenshot the canvas and return a JPEG data URL."""
        png_bytes = canvas.screenshot()
        img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=_JPEG_QUALITY)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return RenderResult(
            image_data_url=f"data:image/jpeg;base64,{b64}",
            errors=errors,
            is_animated=False,
        )

    def _capture_gif(self, page, canvas, errors: list[str]) -> RenderResult:  # type: ignore[no-untyped-def]
        """Capture multiple frames and assemble an animated GIF."""
        frames: list[Image.Image] = []
        for _ in range(_GIF_FRAME_COUNT):
            png_bytes = canvas.screenshot()
            img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
            if img.width > _GIF_MAX_SIZE or img.height > _GIF_MAX_SIZE:
                img.thumbnail((_GIF_MAX_SIZE, _GIF_MAX_SIZE), Image.LANCZOS)
            frames.append(img)
            page.wait_for_timeout(_GIF_FRAME_INTERVAL_MS)

        if not frames:
            return self._capture_jpeg(canvas, errors)

        # Convert RGBA frames to P (palette) mode for GIF
        palette_frames = [f.convert("RGB").quantize(colors=128) for f in frames]

        buf = io.BytesIO()
        palette_frames[0].save(
            buf,
            format="GIF",
            save_all=True,
            append_images=palette_frames[1:],
            duration=_GIF_FRAME_INTERVAL_MS,
            loop=0,
        )

        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return RenderResult(
            image_data_url=f"data:image/gif;base64,{b64}",
            errors=errors,
            is_animated=True,
        )
