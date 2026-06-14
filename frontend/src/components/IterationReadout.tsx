import { Target, Repeat } from "lucide-react";

interface IterationReadoutProps {
  iteration: number;
  maxLoops: number;
  error: number | null;
  errorThreshold: number;
}

/** Shows loop depth i/max and the current perceptual error vs. threshold. */
export default function IterationReadout({
  iteration,
  maxLoops,
  error,
  errorThreshold,
}: IterationReadoutProps) {
  const pct = error == null ? null : error * 100;
  const converged = error != null && error <= errorThreshold;

  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="flex items-center gap-2 rounded-xl border border-edge bg-panel px-4 py-3">
        <Repeat size={16} className="text-accent" />
        <div className="flex flex-col leading-tight">
          <span className="text-[11px] uppercase tracking-wide text-slate-500">Loop</span>
          <span className="font-mono text-lg font-semibold text-slate-100 tabular-nums">
            {iteration}
            <span className="text-slate-500">/{maxLoops}</span>
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-edge bg-panel px-4 py-3">
        <Target size={16} className={converged ? "text-accent2" : "text-amber-400"} />
        <div className="flex flex-col leading-tight">
          <span className="text-[11px] uppercase tracking-wide text-slate-500">
            Error (target &le; {(errorThreshold * 100).toFixed(0)}%)
          </span>
          <span
            className={`font-mono text-lg font-semibold tabular-nums ${
              pct == null ? "text-slate-500" : converged ? "text-accent2" : "text-amber-300"
            }`}
          >
            {pct == null ? "—" : `${pct.toFixed(1)}%`}
          </span>
        </div>
      </div>
    </div>
  );
}
