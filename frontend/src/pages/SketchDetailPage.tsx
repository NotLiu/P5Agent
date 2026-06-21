import { useEffect, useState, useMemo } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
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
  const [selectedIteration, setSelectedIteration] = useState(-1);

  useEffect(() => {
    if (!sketchId) return;
    setLoading(true);
    setError("");
    api
      .getSketchDetail(sketchId)
      .then((data) => {
        setSketch(data);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Failed to load sketch");
      })
      .finally(() => setLoading(false));
  }, [sketchId]);

  const iterations = useMemo(() => {
    if (!sketch?.iterations) return [];
    return [...sketch.iterations].sort((a, b) => a.iteration - b.iteration);
  }, [sketch]);

  const viewed = useMemo(() => {
    if (selectedIteration === -1 || !sketch) {
      return {
        code: sketch?.p5_code ?? null,
        error: null as number | null,
        feedback: null as string | null,
      };
    }
    const snap = iterations.find((s) => s.iteration === selectedIteration);
    if (!snap) {
      return {
        code: sketch.p5_code ?? null,
        error: null as number | null,
        feedback: null as string | null,
      };
    }
    return {
      code: snap.code,
      error: snap.error,
      feedback: snap.feedback,
    };
  }, [selectedIteration, iterations, sketch]);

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

  return (
    <div data-component="SketchDetailPage" className="flex flex-col items-center px-4 py-4 gap-4">
      {/* Thin header bar */}
      <div className="flex w-full max-w-[1056px] items-center gap-3">
        <button
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-slate-200 transition"
        >
          <ArrowLeft size={14} /> Back
        </button>
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-slate-200">
          {sketch.prompt}
        </p>
      </div>

      {/* 50/50 split -- both panels fixed to canvas size (512px) */}
      <div className="flex gap-4">
        <div className="h-[556px] w-[512px] flex-shrink-0">
          <RenderPanel
            code={viewed.code}
            render={null}
            iteration={selectedIteration === -1 ? 0 : selectedIteration}
            rendering={false}
          />
        </div>
        <div className="h-[556px] w-[512px] flex-shrink-0">
          <CodePanel code={viewed.code} editable={false} />
        </div>
      </div>

      {/* Iteration seeker */}
      {iterations.length > 0 && (
        <div className="flex w-full max-w-[1056px] flex-col gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {iterations.map((snap) => {
              const active = selectedIteration === snap.iteration;
              const errorPct =
                snap.error != null
                  ? `${(snap.error * 100).toFixed(0)}%`
                  : null;
              return (
                <button
                  key={snap.iteration}
                  onClick={() => setSelectedIteration(snap.iteration)}
                  className={`rounded-md bg-ink px-2 py-0.5 text-xs transition ${
                    active
                      ? "ring-1 ring-accent text-accent"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <span>{snap.iteration + 1}</span>
                  {errorPct && (
                    <span className="ml-1 text-[10px] text-slate-500">
                      {errorPct}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              onClick={() => setSelectedIteration(-1)}
              className={`rounded-md bg-ink px-2 py-0.5 text-xs transition ${
                selectedIteration === -1
                  ? "ring-1 ring-accent text-accent"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Final
            </button>
          </div>

          {selectedIteration !== -1 && (viewed.error != null || viewed.feedback) && (
            <div className="rounded-lg border border-edge bg-ink px-3 py-2 text-xs text-slate-400">
              {viewed.error != null && (
                <span className="font-medium text-slate-200">
                  Error: {(viewed.error * 100).toFixed(0)}%
                </span>
              )}
              {viewed.feedback && (
                <p className="mt-1 text-slate-500">{viewed.feedback}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
