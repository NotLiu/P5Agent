import { Award, History } from "lucide-react";

export interface TrajectoryIteration {
  iteration: number;
  error: number | null;
}

interface IterationTrajectoryProps {
  iterations: TrajectoryIteration[];
  /** Currently inspected iteration; null = viewing the kept/best result. */
  selected: number | null;
  /** The iteration kept as the final/best result (lowest error). */
  best: number | null;
  onSelect: (iteration: number | null) => void;
}

/**
 * Browsable strip of EVERY iteration in a saved run — including the ones that
 * regressed — each with its own error, so the full trajectory behind the kept
 * best result stays inspectable. The best entry is badged but never hides the
 * others.
 */
export default function IterationTrajectory({
  iterations,
  selected,
  best,
  onSelect,
}: IterationTrajectoryProps) {
  if (iterations.length === 0) return null;
  const sorted = [...iterations].sort((a, b) => a.iteration - b.iteration);

  return (
    <div
      data-component="IterationTrajectory"
      className="flex w-full max-w-[1056px] flex-col gap-2 rounded-xl border border-edge bg-panel px-4 py-3"
    >
      <div className="flex items-center gap-1.5 text-xs text-slate-400">
        <History size={14} className="text-accent" />
        <span className="font-medium">
          Iteration trajectory ({sorted.length})
        </span>
        {best != null && (
          <span className="ml-1 inline-flex items-center gap-1 rounded bg-accent2/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent2">
            <Award size={11} /> best = {best}
          </span>
        )}
        <span className="ml-auto text-[11px] text-slate-500">
          Click an iteration to inspect its code &amp; render
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {sorted.map((it) => {
          const isBest = best != null && it.iteration === best;
          const isSelected =
            selected === it.iteration || (selected == null && isBest);
          const errorPct =
            it.error != null ? `${(it.error * 100).toFixed(0)}%` : "—";

          return (
            <button
              key={it.iteration}
              data-component="IterationTrajectory.Chip"
              data-best={isBest || undefined}
              onClick={() => onSelect(isBest ? null : it.iteration)}
              title={`Iteration ${it.iteration} — error ${errorPct}${
                isBest ? " (best — kept as final result)" : ""
              }`}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                isSelected
                  ? isBest
                    ? "border-accent2/60 bg-accent2/10 text-accent2"
                    : "border-accent/60 bg-accent/10 text-accent"
                  : "border-edge bg-ink text-slate-300 hover:border-slate-500"
              }`}
            >
              {isBest && <Award size={12} className="text-accent2" />}
              <span className="font-mono tabular-nums">#{it.iteration}</span>
              <span className="font-mono tabular-nums text-slate-400">
                {errorPct}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
