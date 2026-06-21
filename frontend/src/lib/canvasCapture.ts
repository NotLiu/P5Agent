/**
 * Capture the p5.js canvas from an iframe as a JPEG data URL.
 *
 * The iframe must use a same-origin blob URL (which RenderPanel already does),
 * so cross-origin restrictions don't apply.
 *
 * @param iframe - The iframe element containing the p5.js sketch
 * @param quality - JPEG quality (0-1), defaults to 0.85
 * @returns A JPEG data URL string, or null if no canvas was found
 */
export function captureCanvas(
  iframe: HTMLIFrameElement,
  quality: number = 0.85
): string | null {
  try {
    const doc = iframe.contentDocument;
    if (!doc) return null;
    const canvas = doc.querySelector("canvas");
    if (!canvas) return null;
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return null;
  }
}

/**
 * Wait for the p5.js sketch in the iframe to be ready, then capture.
 * Polls for a canvas element and waits a settle time for the sketch to draw.
 *
 * @param iframe - The iframe element
 * @param settleMs - Time to wait after canvas appears before capturing (ms)
 * @param timeoutMs - Max time to wait for canvas to appear (ms)
 * @param quality - JPEG quality (0-1)
 * @returns A JPEG data URL string, or null if capture failed
 */
export async function captureCanvasWhenReady(
  iframe: HTMLIFrameElement,
  settleMs: number = 800,
  timeoutMs: number = 5000,
  quality: number = 0.85
): Promise<string | null> {
  const start = Date.now();

  // Poll for the canvas to appear
  while (Date.now() - start < timeoutMs) {
    try {
      const doc = iframe.contentDocument;
      if (doc?.querySelector("canvas")) break;
    } catch {
      // cross-origin or not ready yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  // Wait for the sketch to settle (draw its first frame)
  await new Promise((r) => setTimeout(r, settleMs));

  return captureCanvas(iframe, quality);
}
