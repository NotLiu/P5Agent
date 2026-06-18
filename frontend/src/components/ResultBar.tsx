import { CheckCircle2, AlertTriangle, Download, FileCode } from "lucide-react";
import type { RunStatus } from "../types";
import { downloadImage, downloadText } from "../lib/download";

interface ResultBarProps {
  status: RunStatus;
  phase: "idle" | "running" | "paused" | "done";
  render: string | null;
  code: string | null;
}

export default function ResultBar({ status, phase, render, code }: ResultBarProps) {
  if (phase !== "done") return null;

  const converged = status === "converged";

  return (
    <div
      data-component="ResultBar"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
        converged ? "border-edge bg-panel" : "border-red-500/60 bg-red-950/40"
      }`}
    >
      <div className="flex items-center gap-2">
        {converged ? (
          <CheckCircle2 size={18} className="text-accent2" />
        ) : (
          <AlertTriangle size={18} className="text-red-400" />
        )}
        <span className="text-sm font-medium text-slate-200">
          {converged ? "Converged within target error" : "Stopped at max loops — error still above threshold"}
        </span>
      </div>

      <div data-component="ResultBar.Actions" className="flex items-center gap-2">
        <button
          onClick={() => render && downloadImage(render, "p5agent-render.svg")}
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
