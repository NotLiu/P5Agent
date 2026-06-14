// =============================================================================
// FAKE EVENT SOURCE  (PROVIDED — you do not need to edit this)
//
// This simulates what the real backend will stream in Phase 2. It emits a
// scripted sequence of `StageEvent`s over time so you can build and exercise
// the UI + your state machine WITHOUT any models, API keys, or network.
//
// Your job (in src/hooks/useAgentRun.ts) is to consume these events and fold
// them into `AgentRunState`. Treat this module as a black box that calls your
// `onEvent` callback repeatedly, then resolves.
//
// API:
//   const stop = startFakeRun({ model, mode }, onEvent);
//   // ...later, to cancel early:
//   stop();
// =============================================================================

import type { ModelId, RunMode, StageEvent } from "../types";

export interface FakeRunConfig {
  model: ModelId;
  mode: RunMode;
  /** Override convergence behaviour for testing. Defaults to a realistic run. */
  maxLoops?: number;
  errorThreshold?: number;
}

/** Builds a tiny flat/geometric SVG and returns it as a data URL. */
function svg(body: string, bg = "#0e1726"): string {
  const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" fill="${bg}"/>${body}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(doc)}`;
}

/** The "prompt" we pretend the user asked for: a sun over a calm sea. */
const TARGET_IMAGE = svg(
  `<circle cx="256" cy="180" r="90" fill="#ffcf5c"/>
   <rect y="330" width="512" height="182" fill="#2b6ea3"/>
   <rect y="330" width="512" height="20" fill="#5aa0d6" opacity="0.7"/>`
);

/** Progressive renders that visually + numerically approach the target. */
function renderFor(iteration: number): string {
  // Sun grows toward r=90, sea rises toward y=330, colors firm up.
  const r = Math.min(90, 40 + iteration * 14);
  const seaY = Math.max(330, 420 - iteration * 22);
  const sunColor = iteration < 2 ? "#e6b84a" : "#ffcf5c";
  return svg(
    `<circle cx="256" cy="180" r="${r}" fill="${sunColor}"/>
     <rect y="${seaY}" width="512" height="${512 - seaY}" fill="#2b6ea3"/>`
  );
}

function codeFor(iteration: number): string {
  return `// p5.js — iteration ${iteration}
function setup() {
  createCanvas(512, 512);
  noLoop();
}

function draw() {
  background(14, 23, 38);
  // sun
  noStroke();
  fill(255, 207, 92);
  circle(256, 180, ${Math.min(180, 80 + iteration * 28)});
  // sea
  fill(43, 110, 163);
  rect(0, ${Math.max(330, 420 - iteration * 22)}, 512, 512);
}
`;
}

/**
 * Starts a simulated agent run. Calls `onEvent` for each StageEvent on a
 * timer, mimicking a live stream. Returns a `stop()` to cancel.
 */
export function startFakeRun(
  config: FakeRunConfig,
  onEvent: (event: StageEvent) => void
): () => void {
  const maxLoops = config.maxLoops ?? 10;
  const threshold = config.errorThreshold ?? 0.2;
  const imageGrounded = config.mode === "image_grounded";

  // Build the scripted timeline as [delayMs, event] pairs.
  const timeline: Array<[number, StageEvent]> = [];
  let tokens = 0;
  const bump = (n: number) => (tokens += n);

  if (imageGrounded) {
    timeline.push([
      600,
      {
        stage: "GENERATE_IMAGE",
        iteration: 0,
        tokens: bump(320),
        payload: { targetImage: TARGET_IMAGE, message: "Generated target image (Flux schnell)" },
      },
    ]);
  }

  timeline.push([
    900,
    {
      stage: "GENERATE_CODE",
      iteration: 0,
      tokens: bump(1450),
      payload: { code: codeFor(0), message: "Drafted initial sketch" },
    },
  ]);

  // Refinement loop: RENDER -> COMPARE -> (REVISE) until converged or maxLoops.
  let error = 0.62;
  let converged = false;
  let lastIteration = 0;
  for (let i = 1; i <= maxLoops; i++) {
    lastIteration = i;
    timeline.push([
      700,
      { stage: "RENDER", iteration: i, tokens, payload: { render: renderFor(i) } },
    ]);

    error = Math.max(0.05, error - 0.12 - Math.random() * 0.04);
    const similarity = 1 - error;
    timeline.push([
      500,
      {
        stage: "COMPARE",
        iteration: i,
        error,
        similarity,
        tokens: bump(240),
        payload: { message: `error ${(error * 100).toFixed(1)}%` },
      },
    ]);

    if (error <= threshold) {
      converged = true;
      break;
    }

    timeline.push([
      850,
      {
        stage: "REVISE",
        iteration: i,
        tokens: bump(1600),
        payload: { code: codeFor(i), message: "Revised code from visual feedback" },
      },
    ]);
  }

  timeline.push([
    400,
    {
      stage: "DONE",
      iteration: lastIteration,
      tokens,
      status: converged ? "converged" : "max_loops",
      error,
      similarity: 1 - error,
    },
  ]);

  // Play the timeline with setTimeout chaining; allow cancellation.
  let cancelled = false;
  let handle: ReturnType<typeof setTimeout> | undefined;
  let idx = 0;

  const next = () => {
    if (cancelled || idx >= timeline.length) return;
    const [delay, event] = timeline[idx++];
    handle = setTimeout(() => {
      if (cancelled) return;
      onEvent(event);
      next();
    }, delay);
  };
  next();

  return () => {
    cancelled = true;
    if (handle) clearTimeout(handle);
  };
}
