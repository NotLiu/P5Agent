import { GIFEncoder, quantize, applyPalette } from "gifenc";
import type { IterationSnapshot } from "../types";
import {
  renderCodeToFrame,
  captureAnimatedFrames,
} from "./p5Capture";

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

/** Defaults for the animated capture of the running final/best sketch. */
export const ANIMATED_GIF_SIZE = 256;
export const ANIMATED_GIF_FPS = 10;
export const ANIMATED_GIF_DURATION_MS = 3000;

/** Encode a list of equally-sized RGBA frames into a GIF Blob. */
function encodeFrames(
  frames: Uint8ClampedArray[],
  size: number,
  delayMs: number,
): Blob {
  const gif = GIFEncoder();
  for (const rgba of frames) {
    const palette = quantize(rgba, 256, { format: "rgb565" });
    const index = applyPalette(rgba, palette);
    gif.writeFrame(index, size, size, { palette, delay: delayMs });
  }
  gif.finish();
  return new Blob([new Uint8Array(gif.bytes())], { type: "image/gif" });
}

/**
 * Build an animated GIF that cycles through each iteration's *stored render*.
 * Used by the live generator page, where renders are held in state.
 * Returns a Blob of the GIF, or null if there are fewer than 2 usable renders.
 */
export async function buildIterationGif(
  iterations: IterationSnapshot[],
): Promise<Blob | null> {
  const renders = iterations.filter(
    (it): it is IterationSnapshot & { render: string } => !!it.render,
  );
  if (renders.length < 2) return null;

  const frames: Uint8ClampedArray[] = [];
  for (const it of renders) {
    frames.push(await decodeDataUrl(it.render, GIF_SIZE, GIF_SIZE));
  }
  return encodeFrames(frames, GIF_SIZE, 1000);
}

/**
 * Build an iterations GIF by RENDERING each iteration's stored p5.js code on
 * the client (one frame per iteration, ~1s each — parity with the live page).
 * Used by the saved-sketch viewer, which no longer stores per-iteration images.
 * Returns null if fewer than 2 iterations render successfully.
 */
export async function buildIterationGifFromCode(
  iterations: { code: string | null }[],
): Promise<Blob | null> {
  const coded = iterations.filter((it) => !!it.code && it.code.trim().length > 0);
  if (coded.length < 2) return null;

  const frames: Uint8ClampedArray[] = [];
  for (const it of coded) {
    const frame = await renderCodeToFrame(it.code!, GIF_SIZE);
    if (frame) frames.push(frame);
  }
  if (frames.length < 2) return null;
  return encodeFrames(frames, GIF_SIZE, 1000);
}

/**
 * Build an animated GIF by RUNNING the given (final/best) p5.js code and
 * capturing successive animation frames (default 3s @ 10fps @ 256px).
 * Returns null if there is no runnable code or the sketch never rendered.
 */
export async function buildAnimatedGif(
  code: string | null | undefined,
): Promise<Blob | null> {
  if (!code || !code.trim()) return null;
  const frames = await captureAnimatedFrames(code, {
    size: ANIMATED_GIF_SIZE,
    fps: ANIMATED_GIF_FPS,
    durationMs: ANIMATED_GIF_DURATION_MS,
  });
  if (frames.length === 0) return null;
  return encodeFrames(frames, ANIMATED_GIF_SIZE, Math.round(1000 / ANIMATED_GIF_FPS));
}
