import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2, MessageSquare, Cpu, Coins, Image, CheckCircle2, AlertTriangle, Calendar } from "lucide-react";
import * as api from "../lib/api";
import type { SketchItem } from "../lib/api";
import RenderPanel from "../components/RenderPanel";
import CodePanel from "../components/CodePanel";

export default function SketchDetailPage() {
  const { sketchId } = useParams<{ sketchId: string }>();
  const navigate = useNavigate();

  const [sketch, setSketch] = useState<SketchItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!sketchId) return;
    setLoading(true);
    setError("");
    api
      .getSketchDetail(sketchId)
      .then(setSketch)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Failed to load sketch");
      })
      .finally(() => setLoading(false));
  }, [sketchId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 size={24} className="animate-spin text-accent" />
      </div>
    );
  }

  if (error || !sketch) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-red-400">{error || "Sketch not found"}</p>
        <button
          onClick={() => navigate(-1)}
          className="mt-4 inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-slate-200 transition"
        >
          <ArrowLeft size={14} /> Go back
        </button>
      </div>
    );
  }

  const converged = sketch.status === "converged";
  const errorPct = (parseFloat(sketch.error) * 100).toFixed(1);
  const date = new Date(sketch.created_at).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div data-component="SketchDetailPage" className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8">
      {/* Back button */}
      <button
        onClick={() => navigate(-1)}
        className="inline-flex w-fit items-center gap-1.5 text-sm text-slate-400 hover:text-slate-200 transition"
      >
        <ArrowLeft size={14} /> Back to dashboard
      </button>

      {/* Prompt */}
      <div className="flex items-start gap-2">
        <MessageSquare size={16} className="mt-0.5 shrink-0 text-slate-500" />
        <h1 className="text-lg font-semibold text-slate-100">{sketch.prompt}</h1>
      </div>

      {/* Metadata row */}
      <div className="flex flex-wrap items-center gap-3 text-sm text-slate-400">
        <span
          className={`rounded-md px-2 py-0.5 font-medium ${
            sketch.mode === "image_grounded"
              ? "bg-accent/10 text-accent"
              : "bg-accent2/10 text-accent2"
          }`}
        >
          {sketch.mode === "image_grounded" ? (
            <span className="flex items-center gap-1"><Image size={12} /> Image-grounded</span>
          ) : (
            "Prompt-only"
          )}
        </span>

        <span className="flex items-center gap-1">
          <Cpu size={12} />
          {sketch.model.replace("claude-", "").charAt(0).toUpperCase() +
            sketch.model.replace("claude-", "").slice(1)}
        </span>

        <span className="flex items-center gap-1">
          <Coins size={12} />
          {sketch.token_usage.toLocaleString()} tokens
        </span>

        <span className="flex items-center gap-1">
          {converged ? (
            <CheckCircle2 size={13} className="text-accent2" />
          ) : (
            <AlertTriangle size={13} className="text-amber-400" />
          )}
          {converged ? "Converged" : "Max loops"} ({errorPct}% error)
        </span>

        <span className="flex items-center gap-1 text-slate-500">
          <Calendar size={12} />
          {date}
        </span>
      </div>

      {/* Render + Code panels */}
      <div className="grid min-h-0 grid-cols-1 gap-4 lg:grid-cols-2" style={{ height: "32rem" }}>
        <RenderPanel
          code={sketch.p5_code ?? null}
          render={sketch.render_image_url ?? null}
          iteration={1}
        />
        <CodePanel code={sketch.p5_code ?? null} editable={false} />
      </div>
    </div>
  );
}
