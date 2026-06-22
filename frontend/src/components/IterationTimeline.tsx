import { History, Award } from "lucide-react";
import type { IterationSnapshot } from "../types";

interface IterationTimelineProps {
  iterations: IterationSnapshot[];
  selectedIteration: number | null;
  currentIteration: number;
  onSelect: (iteration: number | null) => void;
  /**
   * The iteration kept as the final/best result (lowest error). Badged here so
   * it's clear which entry is the headline result — without hiding any of the
   * other (including worse) iterations, which stay clickable.
   */
  bestIteration?: number | null;
}

export default function IterationTimeline({
  iterations,
  selectedIteration,
  currentIteration,
  onSelect,
  bestIteration = null,
}: IterationTimelineProps) {
  if (iterations.length === 0) return null;

  // The backend emits iteration 0 for the initial draft and 1..N for
  // refinements; the seeker only surfaces the refinements (display-only).
  const sorted = [...iterations]
    .sort((a, b) => a.iteration - b.iteration)
    .filter((snap) => snap.iteration >= 1);
  if (sorted.length === 0) return null;
  const viewingIdx = selectedIteration ?? currentIteration;
  const lastIteration = sorted[sorted.length - 1].iteration;

  return (
    <div
      data-component="IterationTimeline"
      className="flex items-center gap-3 rounded-xl border border-edge bg-panel px-4 py-2.5"
    >
      <div data-component="IterationTimeline.Label" className="flex items-center gap-1.5 text-xs text-slate-400 shrink-0">
        <History size={14} className="text-accent" />
        <span className="font-medium">
          {viewingIdx}/{lastIteration}
        </span>
        {bestIteration != null && (
          <span
            data-component="IterationTimeline.BestHint"
            className="ml-1 inline-flex items-center gap-1 rounded bg-accent2/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent2"
            title={`Iteration ${bestIteration} was kept as the final result (lowest error)`}
          >
            <Award size={11} /> best = {bestIteration}
          </span>
        )}
      </div>

      <div
        data-component="IterationTimeline.Track"
        className="relative flex flex-1 items-center gap-1 overflow-x-auto"
      >
        {sorted.map((snap) => {
          const active = snap.iteration === viewingIdx;
          const isBest = bestIteration != null && snap.iteration === bestIteration;
          const hasRender = snap.render != null;
          const errorPct = snap.error != null ? `${(snap.error * 100).toFixed(0)}%` : "—";

          return (
            <button
              key={snap.iteration}
              data-component="IterationTimeline.Marker"
              data-best={isBest || undefined}
              onClick={() =>
                onSelect(snap.iteration === currentIteration ? null : snap.iteration)
              }
              className={`group relative flex flex-1 flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 transition-all ${
                active
                  ? "bg-accent/15 ring-1 ring-accent/40"
                  : isBest
                    ? "bg-accent2/10 ring-1 ring-accent2/40"
                    : "hover:bg-white/5"
              }`}
              title={`Iteration ${snap.iteration} — error: ${errorPct}${isBest ? " (best — kept as final result)" : ""}`}
            >
              {isBest && (
                <Award
                  size={11}
                  className="absolute -top-1.5 right-0.5 text-accent2"
                  aria-label="Best iteration"
                />
              )}
              <div
                className={`flex h-10 w-10 items-center justify-center overflow-hidden rounded border transition-all ${
                  hasRender ? "" : "bg-white/5"
                } ${
                  active
                    ? "border-accent ring-1 ring-accent/40"
                    : isBest
                      ? "border-accent2 ring-1 ring-accent2/40"
                      : "border-edge"
                }`}
              >
                {hasRender ? (
                  <img
                    src={snap.render!}
                    alt={`Iteration ${snap.iteration}`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span
                    className={`h-2 w-2 rounded-full transition-all ${
                      active
                        ? "bg-accent scale-125"
                        : isBest
                          ? "bg-accent2 scale-125"
                          : "bg-slate-600"
                    }`}
                  />
                )}
              </div>
              <span
                className={`text-[10px] tabular-nums leading-none ${
                  active
                    ? "text-accent font-semibold"
                    : isBest
                      ? "text-accent2 font-semibold"
                      : "text-slate-500"
                }`}
              >
                {snap.iteration}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
