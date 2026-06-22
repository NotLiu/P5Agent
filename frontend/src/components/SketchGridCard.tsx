import { useNavigate } from "react-router-dom";
import { CheckCircle2, AlertTriangle, Image, MessageSquare } from "lucide-react";
import type { SketchItem } from "../lib/api";

interface SketchGridCardProps {
  sketch: SketchItem;
}

export default function SketchGridCard({ sketch }: SketchGridCardProps) {
  const navigate = useNavigate();
  const converged = sketch.status === "converged";
  const stopped = sketch.status === "stopped";
  const errorPct = (parseFloat(sketch.error) * 100).toFixed(1);

  return (
    <div
      data-component="SketchGridCard"
      className="flex cursor-pointer flex-col overflow-hidden rounded-xl border border-edge bg-panel transition hover:border-edge/80"
      onClick={() => navigate(`/sketch/${sketch.sketch_id}`)}
    >
      {/* Thumbnail */}
      <div className="relative aspect-square w-full bg-ink">
        {sketch.render_image_url ? (
          <img
            src={sketch.render_image_url}
            alt={sketch.prompt}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Image size={32} className="text-slate-600" />
          </div>
        )}
        {/* Status badge overlay */}
        <span
          className={`absolute top-2 right-2 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur-sm ${
            converged
              ? "bg-accent2/80 text-ink"
              : "bg-amber-500/80 text-ink"
          }`}
        >
          {converged ? (
            <CheckCircle2 size={10} />
          ) : (
            <AlertTriangle size={10} />
          )}
          {converged ? "Converged" : stopped ? "Stopped" : "Max loops"}
        </span>
      </div>

      {/* Card body */}
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        {/* Prompt */}
        <div className="flex items-start gap-1.5">
          <MessageSquare size={12} className="mt-0.5 shrink-0 text-slate-500" />
          <p className="text-xs font-medium text-slate-200 line-clamp-2">
            {sketch.prompt}
          </p>
        </div>

        {/* Error badge */}
        <span className="self-start rounded-md bg-white/5 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-400">
          {errorPct}% error
        </span>
      </div>
    </div>
  );
}
