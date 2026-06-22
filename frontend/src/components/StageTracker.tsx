import { Check, Loader2, Pause } from "lucide-react";
import { STAGE_LABELS, STAGE_ORDER, type Stage } from "../types";

interface StageTrackerProps {
  currentStage: Stage | null;
  phase: "idle" | "running" | "paused" | "done" | "queued";
  queuePosition?: number | null;
  queueTotal?: number | null;
}

/** Horizontal stepper showing where the agent is in the pipeline. */
export default function StageTracker({ currentStage, phase, queuePosition, queueTotal }: StageTrackerProps) {
  const currentIdx = currentStage ? STAGE_ORDER.indexOf(currentStage) : -1;
  const paused = phase === "paused";
  const queued = phase === "queued";

  return (
    <div data-component="StageTracker" className="relative flex items-center gap-1 overflow-x-auto rounded-xl border border-edge bg-panel px-4 py-3">
      {STAGE_ORDER.map((stage, i) => {
        const done = currentIdx > i || phase === "done";
        const active = currentIdx === i && (phase === "running" || paused);
        return (
          <div key={stage} className="flex items-center">
            <div className="flex items-center gap-2">
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full border text-xs transition ${
                  done
                    ? "border-accent2 bg-accent2/20 text-accent2"
                    : active
                    ? paused
                      ? "border-amber-500 bg-amber-500/20 text-amber-400"
                      : "border-accent bg-accent/20 text-accent"
                    : "border-edge bg-ink text-slate-500"
                }`}
              >
                {done ? (
                  <Check size={13} />
                ) : active ? (
                  paused ? (
                    <Pause size={13} />
                  ) : (
                    <Loader2 size={13} className="animate-spin" />
                  )
                ) : (
                  i + 1
                )}
              </span>
              <span
                className={`whitespace-nowrap text-xs font-medium transition ${
                  active
                    ? paused
                      ? "text-amber-400"
                      : "text-accent"
                    : done
                    ? "text-slate-300"
                    : "text-slate-500"
                }`}
              >
                {STAGE_LABELS[stage]}
              </span>
            </div>
            {i < STAGE_ORDER.length - 1 && (
              <div className={`mx-2 h-px w-6 ${done ? "bg-accent2/50" : "bg-edge"}`} />
            )}
          </div>
        );
      })}

      {paused && (
        <span className="ml-auto shrink-0 inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-400 ring-1 ring-amber-500/30">
          <Pause size={11} />
          Paused
        </span>
      )}

      {queued && (
        <span className="ml-auto shrink-0 inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-400 ring-1 ring-amber-500/30">
          <Loader2 size={11} className="animate-spin" />
          {queuePosition != null
            ? `Position ${queuePosition} of ${queueTotal ?? queuePosition} in queue`
            : "Waiting for a slot…"}
        </span>
      )}
    </div>
  );
}
