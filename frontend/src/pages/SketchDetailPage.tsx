import { useEffect, useState, useCallback, useMemo } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Loader2,
  Award,
  Eye,
  Download,
  FileCode,
  Film,
  Clapperboard,
} from "lucide-react";
import * as api from "../lib/api";
import type { SketchItem, SketchIteration } from "../lib/api";
import RenderPanel from "../components/RenderPanel";
import CodePanel from "../components/CodePanel";
import IterationTrajectory from "../components/IterationTrajectory";
import ToastContainer, { type ToastData } from "../components/Toast";
import { BACKEND_URL } from "../lib/constants";
import {
  downloadText,
  downloadImage,
  downloadBlob,
  extensionForDataUrl,
} from "../lib/download";
import {
  buildIterationGifFromCode,
  buildAnimatedGif,
  ANIMATED_GIF_SIZE,
} from "../lib/iterationGif";
import { renderCodeToPng } from "../lib/p5Capture";

/**
 * Download affordances for a saved sketch. Mirrors the live page's done-state
 * buttons (ProgressBar): an Iterations GIF, an Animated GIF, plus single-shot
 * Render (PNG) and Code (.js). All GIF/PNG frames are rendered from the stored
 * p5.js CODE on the client (saved sketches no longer store render images).
 */
function DownloadToolbar({
  code,
  render,
  iterations,
  addToast,
}: {
  code: string | null;
  render: string | null;
  iterations: SketchIteration[];
  addToast: (toast: Omit<ToastData, "id">) => void;
}) {
  const [iterBusy, setIterBusy] = useState(false);
  const [animBusy, setAnimBusy] = useState(false);
  const [pngBusy, setPngBusy] = useState(false);

  const codedIterations = iterations.filter(
    (it) => !!it.code && it.code.trim().length > 0,
  );
  const hasCode = !!code && code.trim().length > 0;

  const handleIterationGif = async () => {
    setIterBusy(true);
    try {
      const blob = await buildIterationGifFromCode(codedIterations);
      if (blob) downloadBlob(blob, "p5agent-iterations.gif");
      else addToast({ type: "warning", message: "Could not render enough iterations to build a GIF." });
    } catch {
      addToast({ type: "warning", message: "Failed to build the iterations GIF." });
    } finally {
      setIterBusy(false);
    }
  };

  const handleAnimatedGif = async () => {
    if (!code) return;
    setAnimBusy(true);
    try {
      const blob = await buildAnimatedGif(code);
      if (blob) downloadBlob(blob, "p5agent-animated.gif");
      else addToast({ type: "warning", message: "Could not capture the animation — check the sketch for errors." });
    } catch {
      addToast({ type: "warning", message: "Failed to build the animated GIF." });
    } finally {
      setAnimBusy(false);
    }
  };

  const handleRenderPng = async () => {
    // Prefer the already-rendered image when available (instant); otherwise
    // render the code to a PNG on the client.
    if (render) {
      downloadImage(render, `p5agent-render.${extensionForDataUrl(render)}`);
      return;
    }
    if (!code) return;
    setPngBusy(true);
    try {
      const dataUrl = await renderCodeToPng(code, ANIMATED_GIF_SIZE * 2);
      if (dataUrl) downloadImage(dataUrl, "p5agent-render.png");
      else addToast({ type: "warning", message: "Could not render the sketch to an image." });
    } catch {
      addToast({ type: "warning", message: "Failed to render the sketch image." });
    } finally {
      setPngBusy(false);
    }
  };

  const btn =
    "inline-flex items-center gap-2 rounded-lg border border-edge bg-ink px-3 py-2 text-sm text-slate-200 transition hover:border-accent/50 disabled:opacity-40 disabled:cursor-not-allowed";

  return (
    <div
      data-component="SketchDetailPage.DownloadToolbar"
      className="flex w-full max-w-[1056px] flex-wrap items-center justify-end gap-2"
    >
      <button
        onClick={handleIterationGif}
        disabled={iterBusy || codedIterations.length < 2}
        title={
          codedIterations.length < 2
            ? "Needs at least 2 iterations"
            : "Animated GIF cycling through each iteration"
        }
        className={btn}
      >
        {iterBusy ? <Loader2 size={15} className="animate-spin" /> : <Film size={15} />}
        {iterBusy ? "Encoding\u2026" : "Iterations GIF"}
      </button>
      <button
        onClick={handleAnimatedGif}
        disabled={animBusy || !hasCode}
        title={hasCode ? "Animated GIF of the running sketch" : "No runnable code"}
        className={btn}
      >
        {animBusy ? <Loader2 size={15} className="animate-spin" /> : <Clapperboard size={15} />}
        {animBusy ? "Capturing\u2026" : "Animated GIF"}
      </button>
      <button
        onClick={handleRenderPng}
        disabled={pngBusy || (!render && !hasCode)}
        className={btn}
      >
        {pngBusy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
        {pngBusy ? "Rendering\u2026" : "Render"}
      </button>
      <button
        onClick={() => code && downloadText(code, "sketch.js")}
        disabled={!hasCode}
        className="inline-flex items-center gap-2 rounded-lg bg-accent2 px-3 py-2 text-sm font-semibold text-ink transition hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <FileCode size={15} /> Code
      </button>
    </div>
  );
}

/**
 * The lowest-error iteration is the one the backend kept as the final result
 * (strict `<`, so on a tie the earliest wins — mirroring the agent loop).
 */
function findBestIteration(
  iterations: { iteration: number; error: number | null }[],
): number | null {
  let best: { iteration: number; error: number } | null = null;
  for (const it of iterations) {
    if (it.error != null && (best == null || it.error < best.error)) {
      best = { iteration: it.iteration, error: it.error };
    }
  }
  return best?.iteration ?? null;
}

export default function SketchDetailPage() {
  const { sketchId } = useParams<{ sketchId: string }>();
  const navigate = useNavigate();

  const [sketch, setSketch] = useState<SketchItem | null>(null);
  const [isOwner, setIsOwner] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [editedCode, setEditedCode] = useState<string | null>(null);
  const [editedRender, setEditedRender] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [toasts, setToasts] = useState<ToastData[]>([]);
  // Which iteration the user is inspecting; null = the kept best/final result.
  const [viewingIter, setViewingIter] = useState<number | null>(null);

  // The persisted iteration index is 0-based (entry 0 = the initial draft).
  // Display it 1-based so the trajectory lines up with the live run's 1-based
  // numbering (F5) and the "kept iteration N" terminal line.
  const trajectory = useMemo(
    () =>
      (sketch?.iterations ?? []).map((it) => ({
        iteration: it.iteration + 1,
        error: it.error,
        code: it.code,
      })),
    [sketch],
  );
  const bestIteration = useMemo(() => findBestIteration(trajectory), [trajectory]);
  const viewedSnapshot = useMemo(
    () =>
      viewingIter == null
        ? null
        : trajectory.find((it) => it.iteration === viewingIter) ?? null,
    [viewingIter, trajectory],
  );
  const viewingHistory = viewedSnapshot != null;

  const addToast = useCallback((toast: Omit<ToastData, "id">) => {
    setToasts((prev) => [...prev, { ...toast, id: crypto.randomUUID() }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    if (!sketchId) return;
    setLoading(true);
    setError("");
    api
      .getSketchPublic(sketchId)
      .then(async (data) => {
        setSketch(data);
        setIsOwner(data.is_owner);
        setEditedCode(data.p5_code ?? null);
        // Show the DB image immediately as a placeholder
        setEditedRender(data.render_image_url ?? null);
        // Re-render the code to get a fresh image (animated GIF for animated sketches)
        if (data.p5_code && data.is_owner) {
          try {
            const resp = await fetch(`${BACKEND_URL}/api/render`, {
              method: "POST",
              headers: api.authHeaders(),
              body: JSON.stringify({ code: data.p5_code }),
            });
            if (resp.ok) {
              const renderData = await resp.json();
              if (renderData.image) {
                setEditedRender(renderData.image);
              }
            }
          } catch {
            // Keep the DB image as fallback
          }
        }
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Failed to load sketch");
      })
      .finally(() => setLoading(false));
  }, [sketchId]);

  const handleCodeEdit = useCallback(
    async (code: string) => {
      setEditedCode(code);
      setRendering(true);
      try {
        const resp = await fetch(`${BACKEND_URL}/api/render`, {
          method: "POST",
          headers: api.authHeaders(),
          body: JSON.stringify({ code }),
        });
        if (!resp.ok) {
          addToast({ type: "warning", message: `Render failed (server error ${resp.status}).` });
          return;
        }
        const data = await resp.json();
        if (data.image) {
          setEditedRender(data.image);
        }
        if (Array.isArray(data.errors) && data.errors.length > 0) {
          addToast({ type: "warning", message: `Sketch runtime error: ${data.errors.join("; ")}` });
        } else if (!data.image) {
          addToast({ type: "warning", message: "Render produced no image — check your code for errors." });
        }
      } catch {
        addToast({ type: "warning", message: "Render request failed — is the backend reachable?" });
      } finally {
        setRendering(false);
      }
    },
    [addToast]
  );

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

  // Viewing the kept best result by default; selecting a historical iteration
  // swaps the panels to that iteration's stored code (live-rendered) and the
  // editor goes read-only so the saved best isn't accidentally overwritten.
  const viewedCode = viewingHistory ? viewedSnapshot!.code : editedCode;
  const viewedRender = viewingHistory ? null : editedRender;
  const viewedIteration = viewingHistory
    ? viewedSnapshot!.iteration
    : bestIteration ?? 0;
  const viewedError = viewingHistory
    ? viewedSnapshot!.error
    : bestIteration != null
      ? trajectory.find((it) => it.iteration === bestIteration)?.error ?? null
      : null;
  const errorText = viewedError != null ? `${(viewedError * 100).toFixed(0)}%` : "—";
  const codeEditable = isOwner && !viewingHistory;

  const isErrorRun = sketch.status === "error";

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
        {!isOwner && (
          <span className="text-xs text-slate-400 bg-slate-700/50 rounded px-2 py-1">
            Shared sketch
          </span>
        )}
      </div>

      {/* Which iteration the panels are showing, and whether it's the kept best */}
      <div
        data-component="SketchDetailPage.ViewingBanner"
        className={`flex w-full max-w-[1056px] items-center gap-2 rounded-lg border px-4 py-2 text-sm ${
          isErrorRun
            ? "border-red-500/30 bg-red-500/5 text-red-400"
            : viewingHistory
              ? "border-accent/30 bg-accent/5 text-accent"
              : "border-accent2/30 bg-accent2/5 text-accent2"
        }`}
      >
        {viewingHistory ? <Eye size={14} /> : <Award size={14} />}
        <span>
          {isErrorRun && !viewingHistory
            ? `Error — run failed${trajectory.length > 0 ? ` after ${trajectory.length} iteration${trajectory.length === 1 ? "" : "s"}` : " before code generation"}`
            : viewingHistory
              ? `Viewing iteration ${viewedIteration} — error ${errorText} (not the kept result)`
              : bestIteration != null
                ? `Kept result — best iteration ${viewedIteration} (final error ${errorText})`
                : "Final result"}
        </span>
        {viewingHistory && (
          <button
            onClick={() => setViewingIter(null)}
            className="ml-auto rounded-md bg-accent/20 px-2 py-1 text-[11px] font-medium text-accent transition hover:bg-accent/30"
          >
            Back to best
          </button>
        )}
      </div>

      <DownloadToolbar
        code={viewedCode}
        render={viewedRender}
        iterations={sketch.iterations ?? []}
        addToast={addToast}
      />

      {/* 50/50 split – both panels fixed to canvas size (512px) */}
      <div className="flex gap-4">
        <div className="h-[556px] w-[512px] flex-shrink-0">
          <RenderPanel
            code={viewedCode}
            render={viewedRender}
            iteration={viewedIteration}
            rendering={rendering}
          />
        </div>
        <div className="h-[556px] w-[512px] flex-shrink-0">
          <CodePanel
            code={viewedCode}
            editable={codeEditable}
            onCodeEdit={handleCodeEdit}
          />
        </div>
      </div>

      {trajectory.length > 0 && (
        <IterationTrajectory
          iterations={trajectory.map((it) => ({
            iteration: it.iteration,
            error: it.error,
          }))}
          selected={viewingIter}
          best={bestIteration}
          onSelect={setViewingIter}
        />
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
