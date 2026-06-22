import { useEffect, useRef, useState } from "react";
import { Target, Repeat, Eye, Award } from "lucide-react";
import type { RunStatus } from "../types";

interface IterationReadoutProps {
  iteration: number;
  maxLoops: number;
  error: number | null;
  errorThreshold: number;
  status: RunStatus;
  viewingHistory?: boolean;
  /**
   * The run is done and we're showing the kept BEST iteration (not browsing
   * history). Relabels the panels so the headline number/error is unambiguously
   * the final/best result rather than a per-iteration value.
   */
  isFinal?: boolean;
}

/** Shows loop depth i/max and the current perceptual error vs. threshold. */
export default function IterationReadout({
  iteration,
  maxLoops,
  error,
  errorThreshold,
  status,
  viewingHistory = false,
  isFinal = false,
}: IterationReadoutProps) {
  const pct = error == null ? null : error * 100;
  const converged = error != null && error <= errorThreshold;
  const hitMaxLoops = status === "max_loops";

  const prevMaxLoops = useRef(maxLoops);
  const [pulse, setPulse] = useState(false);

  useEffect(() => {
    if (prevMaxLoops.current !== maxLoops) {
      prevMaxLoops.current = maxLoops;
      setPulse(true);
      const id = setTimeout(() => setPulse(false), 600);
      return () => clearTimeout(id);
    }
  }, [maxLoops]);

  return (
    <div data-component="IterationReadout" className="grid grid-cols-2 gap-3">
      <div
        data-component="IterationReadout.LoopCounter"
        className={`flex items-center gap-2 rounded-xl border px-4 py-3 ${
          isFinal
            ? "border-accent2/40 bg-accent2/5"
            : viewingHistory
              ? "border-accent/40 bg-accent/5"
              : "border-edge bg-panel"
        }`}
      >
        {isFinal ? (
          <Award size={16} className="text-accent2" />
        ) : viewingHistory ? (
          <Eye size={16} className="text-accent" />
        ) : (
          <Repeat size={16} className="text-accent" />
        )}
        <div className="flex flex-col leading-tight">
          <span className="text-[11px] uppercase tracking-wide text-slate-500">
            {isFinal ? "Kept (best)" : viewingHistory ? "Viewing" : "Loop"}
          </span>
          <span className="font-mono text-lg font-semibold text-slate-100 tabular-nums">
            {iteration}
            <span
              className={`text-slate-500 transition-colors duration-500 ${
                pulse ? "!text-amber-400" : ""
              }`}
              style={pulse ? { animation: "maxloops-pulse 600ms ease-out" } : undefined}
            >
              /{maxLoops}
            </span>
          </span>
        </div>
      </div>

      <div
        data-component="IterationReadout.ErrorPanel"
        className={`flex items-center gap-2 rounded-xl border px-4 py-3 ${
          hitMaxLoops
            ? "border-red-500/60 bg-red-950/40"
            : viewingHistory
              ? "border-accent/40 bg-accent/5"
              : "border-edge bg-panel"
        }`}
      >
        <Target
          size={16}
          className={converged ? "text-accent2" : hitMaxLoops ? "text-red-400" : "text-amber-400"}
        />
        <div className="flex flex-col leading-tight">
          <span className="text-[11px] uppercase tracking-wide text-slate-500">
            {isFinal ? "Final error (best)" : `Error (target \u2264 ${(errorThreshold * 100).toFixed(0)}%)`}
          </span>
          <span
            className={`font-mono text-lg font-semibold tabular-nums ${
              pct == null
                ? "text-slate-500"
                : converged
                  ? "text-accent2"
                  : hitMaxLoops
                    ? "text-red-400"
                    : "text-amber-300"
            }`}
          >
            {pct == null ? "—" : `${pct.toFixed(1)}%`}
          </span>
        </div>
      </div>
    </div>
  );
}
