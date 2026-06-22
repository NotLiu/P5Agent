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

/** Download a Blob as a file. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  downloadUrl(url, filename);
  URL.revokeObjectURL(url);
}

/** Map a data URL's MIME type to a sensible file extension. */
export function extensionForDataUrl(dataUrl: string): string {
  const mime = /^data:([^;,]+)[;,]/.exec(dataUrl)?.[1]?.toLowerCase() ?? "";
  switch (mime) {
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/png":
      return "png";
    case "image/svg+xml":
      return "svg";
    case "image/webp":
      return "webp";
    default:
      return "png";
  }
}
