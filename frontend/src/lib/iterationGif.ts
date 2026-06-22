import { GIFEncoder, quantize, applyPalette } from "gifenc";
import type { IterationSnapshot } from "../types";

/** Decode a data-URL image into RGBA pixel data at the given dimensions. */
function decodeDataUrl(
  dataUrl: string,
  width: number,
  height: number,
): Promise<Uint8ClampedArray> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0, width, height);
      resolve(ctx.getImageData(0, 0, width, height).data);
    };
    img.onerror = () => reject(new Error("Failed to decode image"));
    img.src = dataUrl;
  });
}

/** Size to scale iteration frames to (keeps GIF file size reasonable). */
const GIF_SIZE = 512;

/**
 * Build an animated GIF that cycles through each iteration's render.
 * Returns a Blob of the GIF, or null if there are no usable renders.
 */
export async function buildIterationGif(
  iterations: IterationSnapshot[],
): Promise<Blob | null> {
  const renders = iterations
    .filter((it): it is IterationSnapshot & { render: string } => !!it.render);
  if (renders.length < 2) return null;

  const width = GIF_SIZE;
  const height = GIF_SIZE;
  const gif = GIFEncoder();

  for (const it of renders) {
    const rgba = await decodeDataUrl(it.render, width, height);
    const palette = quantize(rgba, 256, { format: "rgb565" });
    const index = applyPalette(rgba, palette);
    gif.writeFrame(index, width, height, { palette, delay: 1000 });
  }

  gif.finish();
  const bytes = gif.bytes();
  return new Blob([new Uint8Array(bytes)], { type: "image/gif" });
}
