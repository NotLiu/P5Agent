import { useEffect, useState, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import * as api from "../lib/api";
import type { SketchItem } from "../lib/api";
import RenderPanel from "../components/RenderPanel";
import CodePanel from "../components/CodePanel";
import ToastContainer, { type ToastData } from "../components/Toast";
import { BACKEND_URL } from "../lib/constants";

export default function SketchDetailPage() {
  const { sketchId } = useParams<{ sketchId: string }>();
  const navigate = useNavigate();

  const [sketch, setSketch] = useState<SketchItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [editedCode, setEditedCode] = useState<string | null>(null);
  const [editedRender, setEditedRender] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [toasts, setToasts] = useState<ToastData[]>([]);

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
      .getSketchDetail(sketchId)
      .then(async (data) => {
        setSketch(data);
        setEditedCode(data.p5_code ?? null);
        // Show the DB image immediately as a placeholder
        setEditedRender(data.render_image_url ?? null);
        // Re-render the code to get a fresh image (animated GIF for animated sketches)
        if (data.p5_code) {
          try {
            const resp = await fetch(`${BACKEND_URL}/api/render`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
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
          headers: { "Content-Type": "application/json" },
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

      {/* 50/50 split – both panels fixed to canvas size (512px) */}
      <div className="flex gap-4">
        <div className="h-[556px] w-[512px] flex-shrink-0">
          <RenderPanel
            code={editedCode}
            render={editedRender}
            iteration={0}
            rendering={rendering}
          />
        </div>
        <div className="h-[556px] w-[512px] flex-shrink-0">
          <CodePanel
            code={editedCode}
            editable={true}
            onCodeEdit={handleCodeEdit}
          />
        </div>
      </div>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
