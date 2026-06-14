"""
smoke_run.py  (PROVIDED end-to-end test)

Drives the real AgentLoop (Claude codegen + Playwright render + vision eval) for a
few loops and prints each StageEvent. Requires backend/.env with ANTHROPIC_API_KEY.
Makes real API calls. Run from backend/:

    python scripts/smoke_run.py "a red circle on a blue background"
"""

from __future__ import annotations

import base64
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.providers.code_generator import CodeGenerator  # noqa: E402
from app.providers.evaluator import Evaluator  # noqa: E402
from app.providers.renderer import Renderer  # noqa: E402
from app.agent.loop import AgentLoop  # noqa: E402
from app.config import resolve_model  # noqa: E402

prompt = sys.argv[1] if len(sys.argv) > 1 else "a red circle on a blue background"
model = resolve_model("claude-haiku")

loop = AgentLoop(
    prompt=prompt,
    model=model,
    mode="prompt_only",
    code_generator=CodeGenerator(model=model),
    renderer=Renderer(),
    evaluator=Evaluator(),
    max_loops=3,
    error_threshold=0.2,
)

last_render = None
for event in loop.run():
    line = f"{event.stage:<14} iter={event.iteration} tokens={event.tokens}"
    if event.error is not None:
        line += f" error={event.error:.2f}"
    if event.status:
        line += f" status={event.status}"
    print(line)
    if event.payload and event.payload.message:
        print(f"   -> {event.payload.message[:120]}")
    if event.payload and event.payload.render:
        last_render = event.payload.render

if last_render:
    _, b64 = last_render.split(",", 1)
    out = Path(__file__).resolve().parent.parent / "smoke_final.png"
    out.write_bytes(base64.b64decode(b64))
    print(f"\nWrote final render -> {out}")
