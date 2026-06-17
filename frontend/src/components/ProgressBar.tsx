import { STAGE_ORDER, STAGE_LABELS, type Stage } from "../types";

interface ProgressBarProps {
  currentStage: Stage | null;
  iteration: number;
  maxLoops: number;
  phase: "idle" | "running" | "done" | "paused";
}

export default function ProgressBar({
  currentStage,
  iteration,
  maxLoops,
  phase,
}: ProgressBarProps) {
  if (phase === "idle") return null;

  const paused = phase === "paused";
  const stageIdx = currentStage ? STAGE_ORDER.indexOf(currentStage) : 0;

  let progress: number;
  if (phase === "done") {
    progress = 100;
  } else {
    // Stages 0-1 (GENERATE_IMAGE, GENERATE_CODE) are pre-loop setup: ~20% of total
    // Stages 2-4 (RENDER, COMPARE, REVISE) repeat per iteration: ~80% of total
    const preLoopWeight = 20;
    const loopWeight = 80;

    if (stageIdx <= 1) {
      progress = (stageIdx / 2) * preLoopWeight;
    } else {
      const loopStageIdx = stageIdx - 2; // 0=RENDER, 1=COMPARE, 2=REVISE
      const loopStageCount = 3;
      const iterationProgress =
        ((iteration - 1) + loopStageIdx / loopStageCount) / maxLoops;
      progress = preLoopWeight + iterationProgress * loopWeight;
    }
  }

  progress = Math.min(100, Math.max(0, progress));

  const label =
    paused
      ? `Paused${currentStage ? ` — ${STAGE_LABELS[currentStage]}` : ""}${iteration > 0 ? ` (loop ${iteration}/${maxLoops})` : ""}`
      : phase === "done"
      ? "Complete"
      : currentStage
      ? `${STAGE_LABELS[currentStage]}${iteration > 0 ? ` (loop ${iteration}/${maxLoops})` : ""}`
      : "Starting…";

  return (
    <div className="flex items-center gap-3 rounded-xl border border-edge bg-panel px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center justify-between">
          <span className={`text-xs font-medium ${paused ? "text-amber-400" : "text-slate-300"}`}>
            {label}
          </span>
          <span className="font-mono text-xs text-slate-500">
            {Math.round(progress)}%
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-ink">
          <div
            className={`h-full rounded-full transition-all duration-500 ease-out ${
              phase === "done"
                ? "bg-accent2"
                : paused
                ? "bg-amber-500"
                : "bg-accent"
            }`}
            style={{
              width: `${progress}%`,
              ...(paused ? { animation: "paused-pulse 2s ease-in-out infinite" } : {}),
            }}
          />
        </div>
      </div>
    </div>
  );
}
