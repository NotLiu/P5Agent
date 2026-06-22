// Render stored p5.js *code* to pixels on the client, so GIF/PNG exports can be
// built without depending on stored render images.
//
// We run each sketch in a HIDDEN, SAME-ORIGIN iframe (via `srcdoc`, no `sandbox`
// attribute). The live RenderPanel iframe uses `sandbox="allow-scripts"` with a
// blob URL, which gives it an opaque origin — its canvas is cross-origin and
// therefore unreadable. A same-origin iframe lets us reach into
// `contentDocument`, grab the p5 `<canvas>`, and read its pixels.
//
// p5.js is vendored and inlined (mirrors RenderPanel) so this never touches the
// network and works offline.
import p5Source from "../vendor/p5.min.js?raw";

// `</script` is escaped so the inlined bundle can't prematurely close the tag.
const P5_INLINE = p5Source.replace(/<\/script/g, "<\\/script");

function buildSketchHtml(code: string): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; padding: 0; overflow: hidden; background: #fff; }
      canvas { display: block; }
    </style>
    <script>${P5_INLINE}</script>
  </head>
  <body>
    <script>
      window.__errors = [];
      window.onerror = function (msg) { window.__errors.push(String(msg)); };
      try {
${code}
      } catch (e) {
        window.__errors.push(String(e));
      }
    </script>
  </body>
</html>`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface P5Frame {
  iframe: HTMLIFrameElement;
  doc: Document;
  destroy(): void;
}

/** Mount a hidden same-origin iframe running the given p5 code. */
function mountSketch(code: string): Promise<P5Frame> {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    // Off-screen + invisible, but still laid out so the sketch animates.
    iframe.style.cssText =
      "position:fixed;left:-10000px;top:0;width:600px;height:600px;border:0;visibility:hidden;pointer-events:none;";
    // No `sandbox` attribute => same-origin => the canvas is readable.
    iframe.srcdoc = buildSketchHtml(code);

    let settled = false;
    iframe.onload = () => {
      if (settled) return;
      settled = true;
      const doc = iframe.contentDocument;
      if (!doc) {
        iframe.remove();
        reject(new Error("Could not access sketch iframe document"));
        return;
      }
      resolve({
        iframe,
        doc,
        destroy: () => {
          try {
            // Stop any running p5 instance before tearing down the iframe.
            const w = iframe.contentWindow as (Window & { p5?: { instances?: { remove(): void }[] } }) | null;
            w?.p5?.instances?.forEach((inst) => inst.remove());
          } catch {
            // ignore cross-state teardown races
          }
          iframe.remove();
        },
      });
    };

    document.body.appendChild(iframe);
  });
}

/** Wait until the sketch has produced a non-empty <canvas>. */
async function waitForCanvas(
  frame: P5Frame,
  timeoutMs = 5000,
): Promise<HTMLCanvasElement> {
  const start = performance.now();
  for (;;) {
    const canvas = frame.doc.querySelector("canvas");
    if (canvas && canvas.width > 0 && canvas.height > 0) return canvas;
    if (performance.now() - start > timeoutMs) {
      throw new Error("p5 sketch did not produce a canvas in time");
    }
    await delay(50);
  }
}

/**
 * Downscale a (possibly large, possibly WebGL) canvas to `size`x`size` RGBA.
 * Drawing through a 2D context handles both 2D and WebGL p5 canvases and gives
 * us readable pixels. A white backfill keeps transparent sketches opaque.
 */
function captureRgba(canvas: HTMLCanvasElement, size: number): Uint8ClampedArray {
  const off = document.createElement("canvas");
  off.width = size;
  off.height = size;
  const ctx = off.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(canvas, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size).data;
}

/**
 * Render a single p5 code string to one RGBA frame at the target size.
 * Returns null if the sketch never produced a canvas.
 */
export async function renderCodeToFrame(
  code: string,
  size: number,
  settleMs = 250,
): Promise<Uint8ClampedArray | null> {
  let frame: P5Frame | null = null;
  try {
    frame = await mountSketch(code);
    const canvas = await waitForCanvas(frame);
    // Let setup() + a few draw() frames run so animated sketches show content.
    await delay(settleMs);
    return captureRgba(canvas, size);
  } catch {
    return null;
  } finally {
    frame?.destroy();
  }
}

/** Render a p5 code string to a PNG data URL (for the Render download). */
export async function renderCodeToPng(
  code: string,
  size: number,
  settleMs = 250,
): Promise<string | null> {
  let frame: P5Frame | null = null;
  try {
    frame = await mountSketch(code);
    const canvas = await waitForCanvas(frame);
    await delay(settleMs);
    const off = document.createElement("canvas");
    off.width = size;
    off.height = size;
    const ctx = off.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(canvas, 0, 0, size, size);
    return off.toDataURL("image/png");
  } catch {
    return null;
  } finally {
    frame?.destroy();
  }
}

export interface AnimatedCaptureOptions {
  size: number;
  fps: number;
  durationMs: number;
  settleMs?: number;
}

/**
 * Run a sketch and capture successive animation frames over `durationMs`.
 * Returns the captured RGBA frames (empty if the sketch never rendered).
 */
export async function captureAnimatedFrames(
  code: string,
  { size, fps, durationMs, settleMs = 250 }: AnimatedCaptureOptions,
): Promise<Uint8ClampedArray[]> {
  const frames: Uint8ClampedArray[] = [];
  let frame: P5Frame | null = null;
  try {
    frame = await mountSketch(code);
    const canvas = await waitForCanvas(frame);
    // Let setup() + the first draw() run so the opening frame isn't a blank
    // (white-backfilled) canvas captured before the sketch has painted.
    await delay(settleMs);
    const frameCount = Math.max(1, Math.round((durationMs / 1000) * fps));
    const interval = 1000 / fps;
    for (let i = 0; i < frameCount; i++) {
      frames.push(captureRgba(canvas, size));
      if (i < frameCount - 1) await delay(interval);
    }
  } catch {
    // return whatever we managed to capture
  } finally {
    frame?.destroy();
  }
  return frames;
}
