import { useNavigate } from "react-router-dom";
import { CheckCircle2, AlertTriangle, XCircle, Trash2, Image, MessageSquare, Cpu, Coins, Repeat } from "lucide-react";
import type { SketchItem } from "../lib/api";

interface SketchHistoryItemProps {
  sketch: SketchItem;
  isOwner: boolean;
  onDelete?: (sketchId: string) => void;
}

export default function SketchHistoryItem({ sketch, isOwner, onDelete }: SketchHistoryItemProps) {
  const navigate = useNavigate();
  const converged = sketch.status === "converged";
  const stopped = sketch.status === "stopped";
  const isError = sketch.status === "error";
  const errorPct = (parseFloat(sketch.error) * 100).toFixed(1);
  const date = new Date(sketch.created_at).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div
      data-component="SketchHistoryItem"
      className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-edge bg-panel p-4 transition hover:border-edge/80"
      onClick={() => navigate(`/sketch/${sketch.sketch_id}`)}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {/* Prompt */}
        <div className="flex items-start gap-2">
          <MessageSquare size={14} className="mt-0.5 shrink-0 text-slate-500" />
          <p className="text-sm font-medium text-slate-200 line-clamp-2 underline-offset-2 hover:underline hover:text-accent transition-colors cursor-pointer">{sketch.prompt}</p>
        </div>

        {/* Metadata row */}
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
          {/* Mode badge */}
          <span
            className={`rounded-md px-2 py-0.5 font-medium ${
              sketch.mode === "image_grounded"
                ? "bg-accent/10 text-accent"
                : "bg-accent2/10 text-accent2"
            }`}
          >
            {sketch.mode === "image_grounded" ? (
              <span className="flex items-center gap-1"><Image size={11} /> Image-grounded</span>
            ) : (
              "Prompt-only"
            )}
          </span>

          {/* Model */}
          <span className="flex items-center gap-1">
            <Cpu size={11} />
            {sketch.model.replace("claude-", "").charAt(0).toUpperCase() +
              sketch.model.replace("claude-", "").slice(1)}
          </span>

          {/* Tokens */}
          <span className="flex items-center gap-1">
            <Coins size={11} />
            {sketch.token_usage.toLocaleString()} tokens
          </span>

          {/* Iterations */}
          {sketch.iterations && sketch.iterations.length > 0 && (
            <span className="flex items-center gap-1">
              <Repeat size={11} />
              {sketch.iterations.length} {sketch.iterations.length === 1 ? "iteration" : "iterations"}
            </span>
          )}

          {/* Status */}
          <span className="flex items-center gap-1">
            {converged ? (
              <CheckCircle2 size={12} className="text-accent2" />
            ) : isError ? (
              <XCircle size={12} className="text-red-400" />
            ) : (
              <AlertTriangle size={12} className="text-amber-400" />
            )}
            {converged ? "Converged" : isError ? "Error" : stopped ? "Stopped" : "Max loops"}
            {!isError && ` (${errorPct}% error)`}
          </span>
        </div>

        {/* Date */}
        <p className="text-xs text-slate-500">{date}</p>
      </div>

      {/* Delete button (owner only) */}
      {isOwner && onDelete && (
        <button
          onClick={(e) => { e.stopPropagation(); onDelete(sketch.sketch_id); }}
          className="shrink-0 rounded-lg border border-edge p-2 text-slate-500 transition hover:border-red-500/50 hover:text-red-400"
          title="Delete sketch"
        >
          <Trash2 size={14} />
        </button>
      )}
    </div>
  );
}
