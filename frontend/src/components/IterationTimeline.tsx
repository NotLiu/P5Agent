import { History } from "lucide-react";
import type { IterationSnapshot } from "../types";

interface IterationTimelineProps {
  iterations: IterationSnapshot[];
  selectedIteration: number | null;
  currentIteration: number;
  onSelect: (iteration: number | null) => void;
}

export default function IterationTimeline({
  iterations,
  selectedIteration,
  currentIteration,
  onSelect,
}: IterationTimelineProps) {
  if (iterations.length === 0) return null;

  const sorted = [...iterations].sort((a, b) => a.iteration - b.iteration);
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
      </div>

      <div
        data-component="IterationTimeline.Track"
        className="relative flex flex-1 items-center gap-1"
      >
        {sorted.map((snap) => {
          const active = snap.iteration === viewingIdx;
          const hasRender = snap.render != null;
          const errorPct = snap.error != null ? `${(snap.error * 100).toFixed(0)}%` : "—";

          return (
            <button
              key={snap.iteration}
              data-component="IterationTimeline.Marker"
              onClick={() =>
                onSelect(snap.iteration === currentIteration ? null : snap.iteration)
              }
              className={`group relative flex flex-1 flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 transition-all ${
                active
                  ? "bg-accent/15 ring-1 ring-accent/40"
                  : "hover:bg-white/5"
              }`}
              title={`Iteration ${snap.iteration} — error: ${errorPct}`}
            >
              <div
                className={`h-2 w-2 rounded-full transition-all ${
                  active
                    ? "bg-accent scale-125"
                    : hasRender
                      ? "bg-slate-400"
                      : "bg-slate-600"
                }`}
              />
              <span
                className={`text-[10px] tabular-nums leading-none ${
                  active ? "text-accent font-semibold" : "text-slate-500"
                }`}
              >
                {snap.iteration}
              </span>
            </button>
          );
        })}
      </div>

      {selectedIteration != null && (
        <button
          data-component="IterationTimeline.LiveButton"
          onClick={() => onSelect(null)}
          className="shrink-0 rounded-md bg-accent/20 px-2 py-1 text-[11px] font-medium text-accent transition hover:bg-accent/30"
        >
          Live
        </button>
      )}
    </div>
  );
}
