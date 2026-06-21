"""
eval_harness.py  —  offline benchmark for the p5.js agent loop (DEV-ONLY).

There is no objective way to tell whether a prompt / model / loop change helps
or regresses the agent. This harness gives you that measurement: it runs a fixed
set of text prompts through the *real* ``AgentLoop`` in **prompt_only** mode
(Claude code generation -> Playwright headless render -> Claude vision judge ->
revise) and records, per prompt:

  - final error (1 - similarity from the vision judge)
  - final status ("converged" | "max_loops")
  - iterations actually run
  - total tokens consumed (cumulative across the run)
  - wall-clock latency: overall, plus a breakdown of time spent in the headless
    RENDER stage vs. the LLM stages (generate / evaluate / revise)

It then prints a readable summary table to stdout and writes a machine-readable
``results.json`` (and optionally ``results.csv``) next to this script or to a
``--out`` path. Aggregates (mean final error, mean iterations, mean tokens,
convergence rate, mean latencies) are computed across the prompts that ran.

Per-stage timing is measured purely by timing the gaps between the StageEvents
that ``AgentLoop.run()`` already yields — each event is emitted right after its
stage's work finishes — so this harness does NOT modify any production code.

This script makes REAL Claude API calls. Keep the prompt set small.

Requirements
------------
  - ``ANTHROPIC_API_KEY`` in the environment (or in ``backend/.env``).
  - Playwright Chromium. If missing, run: ``playwright install chromium``.
  - No database is needed: this drives ``AgentLoop`` / the providers directly,
    not the HTTP endpoint (only SSE persistence touches the DB).
  - Only deps already in ``backend/requirements.txt`` are used. In particular
    NO heavy ML deps and NO image_grounded mode (which needs them).

Usage (run from the ``backend/`` directory)
-------------------------------------------
    python scripts/eval_harness.py
    python scripts/eval_harness.py --model claude-haiku --limit 2
    python scripts/eval_harness.py --prompts scripts/eval_prompts.json --out /tmp/eval
    python scripts/eval_harness.py --max-loops 3 --csv

Flags
-----
    --model <tier>    model tier from config.MODEL_MAP (default: claude-haiku)
    --limit N         only run the first N prompts
    --prompts <path>  JSON file with a list of prompt strings
                      (default: scripts/eval_prompts.json, falls back to a small
                      built-in set if that file is missing)
    --out <path>      output file or directory for results.json/.csv
                      (default: next to this script)
    --max-loops N     override config.MAX_LOOPS for this run
    --csv             also write results.csv
"""

from __future__ import annotations

import argparse
import csv
import json
import statistics
import sys
import time
from dataclasses import asdict, dataclass
from pathlib import Path

# Allow running as a plain script: add backend/ to sys.path.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.agent.loop import AgentLoop  # noqa: E402
from app.config import ERROR_THRESHOLD, MAX_LOOPS, MODEL_MAP, resolve_model  # noqa: E402
from app.providers.code_generator import CodeGenerator  # noqa: E402
from app.providers.evaluator import Evaluator  # noqa: E402
from app.providers.renderer import Renderer  # noqa: E402

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_PROMPTS_FILE = SCRIPT_DIR / "eval_prompts.json"

# Used only if the prompts file is missing/unreadable.
_FALLBACK_PROMPTS = [
    "a red circle on a blue background",
    "a yellow sun setting over a calm ocean horizon",
    "three green triangles arranged in a row on white",
    "a starry night sky with a crescent moon",
    "a simple smiling face with two eyes and a mouth",
]

# StageEvent.stage values whose preceding work is an LLM call vs. a render.
_LLM_STAGES = {"GENERATE_CODE", "COMPARE", "REVISE"}
_RENDER_STAGES = {"RENDER"}


@dataclass
class PromptResult:
    """Metrics for a single prompt run through the agent loop."""

    prompt: str
    status: str | None = None          # "converged" | "max_loops" | "error"
    final_error: float | None = None
    iterations: int = 0
    tokens: int = 0
    latency_total_s: float = 0.0
    latency_llm_s: float = 0.0
    latency_render_s: float = 0.0
    error_message: str | None = None   # populated only if the run raised


def run_one(prompt: str, tier: str, model_id: str, max_loops: int) -> PromptResult:
    """Run a single prompt through the agent loop and collect metrics.

    Per-stage latency is derived by timing the gaps between yielded StageEvents:
    each event is emitted immediately after its stage's work, so the elapsed time
    since the previous event is attributed to the stage that just completed.
    """
    res = PromptResult(prompt=prompt)

    loop = AgentLoop(
        prompt=prompt,
        model=model_id,
        mode="prompt_only",
        code_generator=CodeGenerator(model=model_id, tier=tier),
        renderer=Renderer(),
        evaluator=Evaluator(tier=tier),
        max_loops=max_loops,
        error_threshold=ERROR_THRESHOLD,
    )

    start = time.perf_counter()
    last_t = start
    try:
        for event in loop.run():
            now = time.perf_counter()
            dt = now - last_t
            last_t = now

            if event.stage in _LLM_STAGES:
                res.latency_llm_s += dt
            elif event.stage in _RENDER_STAGES:
                res.latency_render_s += dt

            res.tokens = event.tokens
            if event.iteration > res.iterations:
                res.iterations = event.iteration
            if event.stage == "DONE":
                res.status = event.status
                res.final_error = event.error
    except Exception as exc:  # noqa: BLE001 - record the failure, keep going
        res.status = "error"
        res.error_message = f"{type(exc).__name__}: {exc}"
    finally:
        res.latency_total_s = time.perf_counter() - start

    return res


@dataclass
class Aggregate:
    """Aggregate metrics across the prompts that ran successfully."""

    prompts_run: int = 0
    prompts_ok: int = 0
    prompts_errored: int = 0
    convergence_rate: float | None = None
    mean_final_error: float | None = None
    mean_iterations: float | None = None
    mean_tokens: float | None = None
    mean_latency_total_s: float | None = None
    mean_latency_llm_s: float | None = None
    mean_latency_render_s: float | None = None


def aggregate(results: list[PromptResult]) -> Aggregate:
    agg = Aggregate(prompts_run=len(results))
    ok = [r for r in results if r.status in ("converged", "max_loops")]
    agg.prompts_ok = len(ok)
    agg.prompts_errored = len(results) - len(ok)
    if not ok:
        return agg

    errors = [r.final_error for r in ok if r.final_error is not None]
    agg.convergence_rate = sum(1 for r in ok if r.status == "converged") / len(ok)
    agg.mean_final_error = statistics.fmean(errors) if errors else None
    agg.mean_iterations = statistics.fmean(r.iterations for r in ok)
    agg.mean_tokens = statistics.fmean(r.tokens for r in ok)
    agg.mean_latency_total_s = statistics.fmean(r.latency_total_s for r in ok)
    agg.mean_latency_llm_s = statistics.fmean(r.latency_llm_s for r in ok)
    agg.mean_latency_render_s = statistics.fmean(r.latency_render_s for r in ok)
    return agg


def _fmt(value: float | None, spec: str = ".3f") -> str:
    return format(value, spec) if value is not None else "-"


def print_table(results: list[PromptResult], agg: Aggregate, tier: str, model_id: str) -> None:
    print()
    print(f"Agent loop eval — model tier '{tier}' ({model_id}), mode=prompt_only")
    print("=" * 100)
    header = (
        f"{'#':>2}  {'status':<10} {'error':>6} {'iters':>5} {'tokens':>8} "
        f"{'total_s':>8} {'llm_s':>8} {'render_s':>8}  prompt"
    )
    print(header)
    print("-" * 100)
    for i, r in enumerate(results, 1):
        prompt_cell = r.prompt if len(r.prompt) <= 36 else r.prompt[:33] + "..."
        print(
            f"{i:>2}  {(r.status or '-'):<10} {_fmt(r.final_error, '.2f'):>6} "
            f"{r.iterations:>5} {r.tokens:>8} {r.latency_total_s:>8.2f} "
            f"{r.latency_llm_s:>8.2f} {r.latency_render_s:>8.2f}  {prompt_cell}"
        )
        if r.error_message:
            print(f"     !! {r.error_message}")
    print("-" * 100)
    print(
        f"Aggregate: {agg.prompts_ok}/{agg.prompts_run} ran "
        f"({agg.prompts_errored} errored)  |  "
        f"convergence={_fmt(agg.convergence_rate, '.0%')}  "
        f"mean_error={_fmt(agg.mean_final_error, '.3f')}  "
        f"mean_iters={_fmt(agg.mean_iterations, '.2f')}  "
        f"mean_tokens={_fmt(agg.mean_tokens, '.0f')}"
    )
    print(
        f"           mean latency: total={_fmt(agg.mean_latency_total_s, '.2f')}s  "
        f"llm={_fmt(agg.mean_latency_llm_s, '.2f')}s  "
        f"render={_fmt(agg.mean_latency_render_s, '.2f')}s"
    )
    print("=" * 100)


def load_prompts(path: Path) -> list[str]:
    if not path.is_file():
        print(f"[warn] prompts file {path} not found; using built-in fallback set.")
        return list(_FALLBACK_PROMPTS)
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, list) or not all(isinstance(p, str) for p in data):
        raise SystemExit(f"{path} must contain a JSON array of prompt strings.")
    return data


def resolve_out_paths(out: str | None, want_csv: bool) -> tuple[Path, Path | None]:
    """Resolve the --out value into (json_path, csv_path)."""
    if out is None:
        base_dir, stem = SCRIPT_DIR, "results"
    else:
        p = Path(out)
        if p.is_dir() or out.endswith(("/", "\\")):
            base_dir, stem = p, "results"
        else:
            base_dir, stem = p.parent, p.stem or "results"
    base_dir.mkdir(parents=True, exist_ok=True)
    json_path = base_dir / f"{stem}.json"
    csv_path = base_dir / f"{stem}.csv" if want_csv else None
    return json_path, csv_path


def write_results(
    json_path: Path,
    csv_path: Path | None,
    results: list[PromptResult],
    agg: Aggregate,
    meta: dict,
) -> None:
    payload = {
        "meta": meta,
        "aggregate": asdict(agg),
        "results": [asdict(r) for r in results],
    }
    json_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"\nWrote {json_path}")

    if csv_path is not None:
        fields = list(PromptResult.__dataclass_fields__.keys())
        with csv_path.open("w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=fields)
            writer.writeheader()
            for r in results:
                writer.writerow(asdict(r))
        print(f"Wrote {csv_path}")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Offline benchmark for the p5.js agent loop (prompt_only mode).",
    )
    parser.add_argument(
        "--model", default="claude-haiku",
        help=f"model tier (default: claude-haiku). Choices: {', '.join(sorted(MODEL_MAP))}",
    )
    parser.add_argument("--limit", type=int, default=None, help="only run the first N prompts")
    parser.add_argument(
        "--prompts", default=str(DEFAULT_PROMPTS_FILE),
        help="JSON file with a list of prompt strings",
    )
    parser.add_argument("--out", default=None, help="output file or directory for results.json/.csv")
    parser.add_argument("--max-loops", type=int, default=MAX_LOOPS, help=f"max iterations (default: {MAX_LOOPS})")
    parser.add_argument("--csv", action="store_true", help="also write results.csv")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    if args.model not in MODEL_MAP:
        raise SystemExit(f"Unknown model tier '{args.model}'. Choices: {', '.join(sorted(MODEL_MAP))}")

    prompts = load_prompts(Path(args.prompts))
    if args.limit is not None:
        prompts = prompts[: args.limit]
    if not prompts:
        raise SystemExit("No prompts to run.")

    tier = args.model
    model_id = resolve_model(tier)

    print(
        f"Running {len(prompts)} prompt(s) through the agent loop "
        f"(tier='{tier}' -> '{model_id}', max_loops={args.max_loops}, "
        f"error_threshold={ERROR_THRESHOLD})..."
    )

    run_started = time.time()
    results: list[PromptResult] = []
    try:
        for i, prompt in enumerate(prompts, 1):
            print(f"  [{i}/{len(prompts)}] {prompt!r}", flush=True)
            res = run_one(prompt, tier, model_id, args.max_loops)
            results.append(res)
            print(
                f"      -> status={res.status} error={_fmt(res.final_error, '.2f')} "
                f"iters={res.iterations} tokens={res.tokens} "
                f"total={res.latency_total_s:.2f}s",
                flush=True,
            )
    finally:
        # Release the per-thread headless browser launched by the renderer.
        Renderer.shutdown_thread()

    agg = aggregate(results)
    print_table(results, agg, tier, model_id)

    meta = {
        "model_tier": tier,
        "model_id": model_id,
        "mode": "prompt_only",
        "max_loops": args.max_loops,
        "error_threshold": ERROR_THRESHOLD,
        "num_prompts": len(prompts),
        "prompts_file": str(Path(args.prompts)),
        "started_unix": run_started,
        "wall_clock_s": time.time() - run_started,
    }
    json_path, csv_path = resolve_out_paths(args.out, args.csv)
    write_results(json_path, csv_path, results, agg, meta)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
