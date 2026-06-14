"""
check_render.py  (PROVIDED smoke test)

Verifies the Playwright renderer works end-to-end WITHOUT any API key or the agent
loop. Renders a hard-coded p5.js sketch and writes the PNG to render_sample.png.

Run from the backend/ directory:
    python scripts/check_render.py
"""

from __future__ import annotations

import base64
import sys
from pathlib import Path

# Allow running as a plain script: add backend/ to sys.path.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.providers.renderer import Renderer  # noqa: E402

SAMPLE = """
function setup() {
  createCanvas(512, 512);
  noLoop();
}
function draw() {
  background(14, 23, 38);
  noStroke();
  fill(255, 207, 92);
  circle(256, 180, 160);
  fill(43, 110, 163);
  rect(0, 330, 512, 182);
}
"""


def main() -> None:
    result = Renderer().render(SAMPLE)
    if result.errors:
        print("Sketch reported errors:", result.errors)
    if not result.image_data_url:
        print("FAILED: no image produced.")
        sys.exit(1)

    _, b64 = result.image_data_url.split(",", 1)
    out = Path(__file__).resolve().parent.parent / "render_sample.png"
    out.write_bytes(base64.b64decode(b64))
    print(f"OK — wrote {out} ({len(b64)} b64 chars)")


if __name__ == "__main__":
    main()
