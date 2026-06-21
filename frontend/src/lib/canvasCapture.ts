// =============================================================================
// Canvas capture utilities — stub for compilation.
// The real implementation is being built by another child session.
// =============================================================================

/**
 * Synchronously capture the current canvas content from an iframe.
 * Returns a data URL or null if no canvas is found.
 */
export function captureCanvas(
  iframe: HTMLIFrameElement,
  _quality?: number,
): string | null {
  try {
    const canvas =
      iframe.contentDocument?.querySelector("canvas") ??
      iframe.contentWindow?.document.querySelector("canvas");
    if (!canvas) return null;
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

/**
 * Wait for the canvas inside an iframe to settle, then capture it.
 * Returns a data URL or null on timeout.
 */
export async function captureCanvasWhenReady(
  iframe: HTMLIFrameElement,
  _settleMs?: number,
  timeoutMs = 5000,
  quality?: number,
): Promise<string | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const result = captureCanvas(iframe, quality);
    if (result) return result;
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}
