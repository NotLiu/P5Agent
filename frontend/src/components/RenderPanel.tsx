import { useEffect, useRef, useMemo, useState } from "react";
import { MonitorPlay, Loader2, Play, Image as ImageIcon } from "lucide-react";
import Panel from "./Panel";
// Pinned p5.js (v1.9.4) vendored in the repo and bundled by Vite, then inlined
// into the sandboxed iframe so the live preview never depends on a CDN and
// works fully offline. `?raw` imports the file contents as a string.
import p5Source from "../vendor/p5.min.js?raw";

interface RenderPanelProps {
  render: string | null;
  code: string | null;
  iteration: number;
  rendering?: boolean;
  /** True while the agent is computing the next render (codegen/render/revise). */
  agentWorking?: boolean;
}

// p5.js is inlined from the vendored bundle, so the iframe's script-src only
// needs 'unsafe-inline' — no CDN origin. `</script` is escaped so the bundle
// can't prematurely close the inline <script> tag.
const P5_INLINE = p5Source.replace(/<\/script/g, "<\\/script");

function buildSketchHtml(code: string): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none';"
    />
    <script>${P5_INLINE}</script>
    <style>
      html, body { margin: 0; padding: 0; overflow: hidden; background: #fff; width: 100%; height: 100%; }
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

export default function RenderPanel({
  render,
  code,
  iteration,
  rendering = false,
  agentWorking = false,
}: RenderPanelProps) {
  const [liveMode, setLiveMode] = useState(true);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const blobUrlRef = useRef<string | null>(null);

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
  const hasContent = (showLive && !!blobUrl) || hasRender;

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
          {!rendering && agentWorking && hasContent && (
            <span className="inline-flex items-center gap-1 text-xs text-accent">
              <Loader2 size={13} className="animate-spin" /> Working…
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
              iteration {iteration}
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
            title={`live sketch iteration ${iteration}`}
            sandbox="allow-scripts"
            className="w-full rounded-lg border border-edge"
            style={{ aspectRatio: "1", maxWidth: "512px", background: "#fff" }}
          />
        ) : hasRender ? (
          <img
            src={render}
            alt={`render iteration ${iteration}`}
            className="w-full rounded-lg border border-edge object-contain"
            style={{ aspectRatio: "1", maxWidth: "512px" }}
          />
        ) : agentWorking ? (
          <div className="flex flex-col items-center gap-3 text-slate-400">
            <Loader2 size={28} className="animate-spin text-accent" />
            <span className="text-sm">Working…</span>
          </div>
        ) : (
          <p className="text-center text-sm text-slate-600">
            Rendered canvas will appear here each loop
          </p>
        )}
      </div>
    </Panel>
  );
}
