// Small helpers to download in-memory artifacts (no backend needed for Phase 1).

/** Triggers a browser download for any data/blob URL. */
function downloadUrl(url: string, filename: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Download a string as a file (used for the .js code). */
export function downloadText(text: string, filename: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  downloadUrl(url, filename);
  URL.revokeObjectURL(url);
}

/** Download an image data URL (used for the rendered canvas). */
export function downloadImage(dataUrl: string, filename: string) {
  downloadUrl(dataUrl, filename);
}
