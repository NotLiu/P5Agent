import { Download, FileCode } from "lucide-react";
import { downloadImage, downloadText } from "../lib/download";

interface ResultBarProps {
  phase: "idle" | "running" | "paused" | "done";
  render: string | null;
  code: string | null;
}

export default function ResultBar({ phase, render, code }: ResultBarProps) {
  if (phase !== "done") return null;

  return (
    <div
      data-component="ResultBar"
      className="flex items-center gap-2"
    >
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
  );
}
