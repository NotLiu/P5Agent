"""
renderer.py  (PROVIDED)

The "environment" for the visual agent: it runs the model's p5.js code in a real
headless browser, lets the sketch draw, screenshots the canvas, and returns the
image as a PNG data URL (plus any runtime errors the sketch threw).

This is the Phase-2 analog of the CLI lab's `environment.run`: action (code) in,
observation (image + errors) out.

Uses Playwright's SYNC API. That's fine because the whole agent loop runs in a
worker thread (see app/sse.py), not on the async event loop.

One-time setup after `pip install -r requirements.txt`:
    playwright install chromium
"""

from __future__ import annotations

import base64
from dataclasses import dataclass, field
from pathlib import Path

from playwright.sync_api import sync_playwright

from ..config import CANVAS_SIZE

_TEMPLATE = (Path(__file__).resolve().parent.parent / "templates" / "sketch.html").read_text(
    encoding="utf-8"
)


@dataclass
class RenderResult:
    """What the environment observed after running the sketch."""

    image_data_url: str | None  # PNG data URL of the canvas, or None if nothing rendered
    errors: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return self.image_data_url is not None and not self.errors


class Renderer:
    def __init__(self, canvas_size: int = CANVAS_SIZE, settle_ms: int = 600) -> None:
        self.canvas_size = canvas_size
        self.settle_ms = settle_ms

    def render(self, code: str) -> RenderResult:
        """Run `code` as a p5.js sketch and screenshot the resulting canvas."""
        html = _TEMPLATE.replace("/* __SKETCH__ */", code)

        with sync_playwright() as p:
            browser = p.chromium.launch(args=["--no-sandbox"])
            page = browser.new_page(viewport={"width": self.canvas_size, "height": self.canvas_size})
            try:
                page.set_content(html, wait_until="networkidle")
                # Wait for our readiness flag (set after setup()/draw() ran once).
                try:
                    page.wait_for_function("window.__ready === true", timeout=5000)
                except Exception:
                    pass  # fall through; we may still have a canvas or errors to report
                page.wait_for_timeout(self.settle_ms)

                errors: list[str] = page.evaluate("window.__errors || []")

                canvas = page.query_selector("canvas")
                if canvas is None:
                    errors = errors or ["No <canvas> was created — did setup() call createCanvas()?"]
                    return RenderResult(image_data_url=None, errors=errors)

                png_bytes = canvas.screenshot()
                b64 = base64.b64encode(png_bytes).decode("ascii")
                return RenderResult(
                    image_data_url=f"data:image/png;base64,{b64}",
                    errors=errors,
                )
            finally:
                browser.close()
