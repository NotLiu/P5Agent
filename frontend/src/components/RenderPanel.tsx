import { useEffect, useRef, useMemo, useState, forwardRef, useImperativeHandle } from "react";
import { MonitorPlay, Loader2, Play, Image as ImageIcon } from "lucide-react";
import Panel from "./Panel";

export interface RenderPanelHandle {
  /** Get a reference to the live iframe element (null if not in live mode). */
  getIframe: () => HTMLIFrameElement | null;
}

interface RenderPanelProps {
  render: string | null;
  code: string | null;
  iteration: number;
  rendering?: boolean;
}

const P5_CDN = "https://cdn.jsdelivr.net/npm/p5@1.9.4/lib/p5.min.js";

function buildSketchHtml(code: string): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <script src="${P5_CDN}"></script>
    <style>
      html, body { margin: 0; padding: 0; overflow: hidden; background: #0f172a; width: 100%; height: 100%; }
      main { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; }
      canvas { display: block; max-width: 100%; max-height: 100%; }
    </style>
  </head>
  <body>
    <main></main>
    <script>
      window.__errors = [];
      window.onerror = function (msg, src, line, col) {
        window.__errors.push(String(msg) + " (line " + line + ")");
      };
      try {
        ${code}
      } catch (e) {
        window.__errors.push(String(e));
      }
    </script>
  </body>
</html>`;
}

const RenderPanel = forwardRef<RenderPanelHandle, RenderPanelProps>(
  function RenderPanel({ render, code, iteration, rendering = false }, ref) {
    const [liveMode, setLiveMode] = useState(true);
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const blobUrlRef = useRef<string | null>(null);

    useImperativeHandle(ref, () => ({
      getIframe: () => iframeRef.current,
    }));

    // Regenerate blob URL when code changes OR when switching to live mode
    const blobUrl = useMemo(() => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
      if (!code || !liveMode) return null;
      const html = buildSketchHtml(code);
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      blobUrlRef.current = url;
      return url;
    }, [code, liveMode]);

    // Cleanup on unmount only
    useEffect(() => {
      return () => {
        if (blobUrlRef.current) {
          URL.revokeObjectURL(blobUrlRef.current);
          blobUrlRef.current = null;
        }
      };
    }, []);

    const hasCode = !!code;
    const hasRender = !!render;
    const showLive = liveMode && hasCode;

    return (
      <Panel
        title="Sketch Render"
        componentName="RenderPanel"
        icon={<MonitorPlay size={15} className="text-accent2" />}
        right={
          <div className="flex items-center gap-2">
            {rendering && (
              <span className="inline-flex items-center gap-1 text-xs text-accent">
                <Loader2 size={13} className="animate-spin" /> Rendering…
              </span>
            )}
            {hasCode && (
              <button
                onClick={() => setLiveMode(!liveMode)}
                className="inline-flex items-center gap-1 rounded-md bg-ink px-2 py-0.5 text-xs text-slate-400 transition hover:text-white"
                title={liveMode ? "Show static screenshot" : "Play live animation"}
              >
                {liveMode ? (
                  <>
                    <ImageIcon size={12} /> Static
                  </>
                ) : (
                  <>
                    <Play size={12} /> Live
                  </>
                )}
              </button>
            )}
            {(hasRender || hasCode) && (
              <span className="rounded-md bg-ink px-2 py-0.5 text-xs text-slate-400">
                iteration {iteration + 1}
              </span>
            )}
          </div>
        }
      >
        <div className="flex h-full items-center justify-center">
          {showLive && blobUrl ? (
            <iframe
              ref={iframeRef}
              src={blobUrl}
              title={`live sketch iteration ${iteration + 1}`}
              sandbox="allow-scripts allow-same-origin"
              className="w-full rounded-lg border border-edge"
              style={{ aspectRatio: "1", maxWidth: "512px", background: "#0f172a" }}
            />
          ) : hasRender ? (
            <img
              src={render}
              alt={`render iteration ${iteration + 1}`}
              className="w-full rounded-lg border border-edge object-contain"
              style={{ aspectRatio: "1", maxWidth: "512px" }}
            />
          ) : (
            <p className="text-center text-sm text-slate-600">
              Rendered canvas will appear here each loop
            </p>
          )}
        </div>
      </Panel>
    );
  }
);

export default RenderPanel;
