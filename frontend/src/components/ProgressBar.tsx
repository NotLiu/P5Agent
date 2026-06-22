import { useEffect, useRef, useState } from "react";
import { Download, FileCode, Film, Loader2, Play, Pause, Square } from "lucide-react";
import { downloadImage, downloadText, downloadBlob, extensionForDataUrl } from "../lib/download";
import { buildIterationGif } from "../lib/iterationGif";
import { STAGE_ORDER, STAGE_LABELS, type Stage, type RunStatus, type IterationSnapshot } from "../types";

interface ProgressBarProps {
  currentStage: Stage | null;
  iteration: number;
  maxLoops: number;
  phase: "idle" | "running" | "paused" | "done" | "queued";
  status?: RunStatus;
  render?: string | null;
  code?: string | null;
  iterations?: IterationSnapshot[];
  queuePosition?: number | null;
  queueTotal?: number | null;
  onStop?: () => void;
  onPause?: () => void;
  onResume?: () => void;
}

function IterationGifButton({ iterations }: { iterations: IterationSnapshot[] }) {
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    setBusy(true);
    try {
      const blob = await buildIterationGif(iterations);
      if (blob) downloadBlob(blob, "p5agent-iterations.gif");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      onClick={handleClick}
      disabled={busy}
      className="inline-flex items-center gap-2 rounded-lg border border-edge bg-ink px-3 py-2 text-sm text-slate-200 transition hover:border-accent/50 disabled:opacity-40"
    >
      <Film size={15} /> {busy ? "Encoding\u2026" : "Iterations GIF"}
    </button>
  );
}

export default function ProgressBar({
  currentStage,
  iteration,
  maxLoops,
  phase,
  status,
  render,
  code,
  iterations,
  queuePosition,
  queueTotal,
  onStop,
  onPause,
  onResume,
}: ProgressBarProps) {
  const progressFloorRef = useRef(0);

  useEffect(() => {
    if (phase === "running" && iteration <= 1 && (!currentStage || STAGE_ORDER.indexOf(currentStage) <= 1)) {
      progressFloorRef.current = 0;
    }
  }, [phase, iteration, currentStage]);

  if (phase === "idle") return null;

  if (phase === "queued") {
    const headline =
      queuePosition != null
        ? `Position ${queuePosition} of ${queueTotal ?? queuePosition} in queue`
        : "Waiting for a slot…";
    return (
      <div className="flex items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3">
        <Loader2 size={20} className="shrink-0 animate-spin text-amber-400" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-amber-400">{headline}</p>
          <p className="mt-0.5 text-xs text-slate-400">
            You'll start automatically when a slot frees up.
          </p>
        </div>
        {onStop && (
          <button onClick={onStop} className="ml-auto shrink-0 inline-flex items-center gap-2 rounded-lg bg-red-500/90 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-red-500">
            <Square size={13} /> Cancel
          </button>
        )}
      </div>
    );
  }

  if (phase === "done") {
    const stopped = status === "stopped";
    const disconnected = status === "disconnected";
    const isError = status === "error";
    const doneLabel = disconnected
      ? "Connection lost"
      : isError
        ? "Run errored"
        : stopped
          ? "Run stopped"
          : "Generation complete";
    const doneColor = disconnected || isError
      ? "text-red-400"
      : stopped
        ? "text-amber-400"
        : "text-emerald-400";
    const rendersAvailable = (iterations ?? []).filter((it) => it.render).length > 1;

    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-edge bg-panel px-4 py-2.5">
        <span className={`text-xs font-medium ${doneColor}`}>
          {doneLabel}
        </span>
        <div className="flex items-center gap-2">
          {rendersAvailable && (
            <IterationGifButton iterations={iterations!} />
          )}
          <button
            onClick={() => render && downloadImage(render, `p5agent-render.${extensionForDataUrl(render)}`)}
            disabled={!render}
            className="inline-flex items-center gap-2 rounded-lg border border-edge bg-ink px-3 py-2 text-sm text-slate-200 transition hover:border-accent/50 disabled:opacity-40"
          >
            <Download size={15} /> Render
          </button>
          <button
            onClick={() => code && downloadText(code, "sketch.js")}
            disabled={!code}
            className="inline-flex items-center gap-2 rounded-lg bg-accent2 px-3 py-2 text-sm font-semibold text-ink transition hover:brightness-110 disabled:opacity-40"
          >
            <FileCode size={15} /> Code
          </button>
        </div>
      </div>
    );
  }

  const paused = phase === "paused";
  const stageIdx = currentStage ? STAGE_ORDER.indexOf(currentStage) : 0;

  // Stages 0-1 (GENERATE_IMAGE, GENERATE_CODE) are pre-loop setup: ~20% of total
  // Stages 2-4 (RENDER, COMPARE, REVISE) repeat per iteration: ~80% of total
  const preLoopWeight = 20;
  const loopWeight = 80;
  let progress: number;

  if (stageIdx <= 1) {
    progress = (stageIdx / 2) * preLoopWeight;
  } else {
    const loopStageIdx = stageIdx - 2; // 0=RENDER, 1=COMPARE, 2=REVISE
    const loopStageCount = 3;
    const iterationProgress =
      ((iteration - 1) + loopStageIdx / loopStageCount) / maxLoops;
    progress = preLoopWeight + iterationProgress * loopWeight;
  }

  progress = Math.min(100, Math.max(0, progress));
  progress = Math.max(progress, progressFloorRef.current);
  progressFloorRef.current = progress;

  const label = paused
    ? `Paused${currentStage ? ` — ${STAGE_LABELS[currentStage]}` : ""}${iteration > 0 ? ` (loop ${iteration}/${maxLoops})` : ""}`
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
              paused ? "bg-amber-500" : "bg-accent"
            }`}
            style={{
              width: `${progress}%`,
              ...(paused ? { animation: "paused-pulse 2s ease-in-out infinite" } : {}),
            }}
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        {phase === "paused" && onResume && (
          <button onClick={onResume} className="inline-flex items-center gap-2 rounded-lg bg-amber-500/90 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-amber-500">
            <Play size={13} /> Resume
          </button>
        )}
        {phase === "running" && onPause && (
          <button onClick={onPause} className="inline-flex items-center gap-2 rounded-lg bg-amber-500/90 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-amber-500">
            <Pause size={13} /> Pause
          </button>
        )}
        {(phase === "running" || phase === "paused") && onStop && (
          <button onClick={onStop} className="inline-flex items-center gap-2 rounded-lg bg-red-500/90 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-red-500">
            <Square size={13} /> Stop
          </button>
        )}
      </div>
    </div>
  );
}
