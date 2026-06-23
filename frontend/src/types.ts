// =============================================================================
// Shared types for the P5Agent harness UI.
//
// These are the CONTRACT between three things:
//   1. The fake event source (src/lib/fakeEventSource.ts)  -> emits StageEvent
//   2. Your state machine    (src/hooks/useAgentRun.ts)     -> reduces -> AgentRunState
//   3. The visual components  (src/components/*)             -> render AgentRunState
//
// In Phase 2 the real backend SSE stream will emit these same StageEvent objects,
// so anything you build against this contract in Phase 1 keeps working later.
// =============================================================================

/** The ordered pipeline stages the agent moves through. */
export type Stage =
  | "GENERATE_IMAGE" // text -> target image
  | "GENERATE_CODE" // target image -> initial p5.js code
  | "RENDER" // run the sketch, screenshot the canvas
  | "COMPARE" // score render vs prompt (+ target) -> error: deterministic ONNX CLIP cosine in image_grounded, else LLM vision judge
  | "REVISE" // feed error + render back, rewrite code
  | "DONE" // terminal
  | "PAUSED" // user-initiated pause for revision
  | "RESUMED" // resumed after revision
  | "REVISION_QUEUED" // user revision message queued
  | "QUEUED" // run is waiting for a concurrency slot
  | "QUEUE_CLEARED"; // slot acquired after being queued

/** Ordered list, handy for the stage tracker stepper UI. */
export const STAGE_ORDER: Stage[] = [
  "GENERATE_IMAGE",
  "GENERATE_CODE",
  "RENDER",
  "COMPARE",
  "REVISE",
  "DONE",
];

/** Human-readable labels for each stage. */
export const STAGE_LABELS: Record<Stage, string> = {
  GENERATE_IMAGE: "Generate Image",
  GENERATE_CODE: "Generate Code",
  RENDER: "Render",
  COMPARE: "Compare",
  REVISE: "Revise",
  DONE: "Done",
  PAUSED: "Paused",
  RESUMED: "Resumed",
  REVISION_QUEUED: "Revision Queued",
  QUEUED: "Queued",
  QUEUE_CLEARED: "Queue Cleared",
};

/**
 * How a run ended. `null` while still running / idle.
 * `disconnected` is a CLIENT-only terminal: the SSE stream dropped and reconnect
 * was exhausted, so the UI stops waiting (the backend run may still be finishing
 * and persists independently). The backend never emits this status.
 */
export type RunStatus = "converged" | "max_loops" | "stopped" | "error" | "disconnected" | null;

/** Point-in-time snapshot of a single iteration's artifacts. */
export interface IterationSnapshot {
  iteration: number;
  code: string | null;
  render: string | null;
  error: number | null;
}

/** Which model tier drives codegen/revision. */
export type ModelId =
  | "claude-opus" | "claude-sonnet" | "claude-haiku"
  | "minimax-m3" | "minimax-m2.7" | "minimax-m2.5"
  | "qwen3.7-max" | "qwen3.7-plus" | "qwen3.6-plus";

/** image_grounded = generate a target image; prompt_only = skip it. */
export type RunMode = "image_grounded" | "prompt_only";

/**
 * A lightweight pointer to an image that already lives elsewhere in state
 * (an iteration's render or the run's target image). Chat messages store this
 * instead of an inline copy of the (up to ~1MB) data URL, so a render isn't
 * held three times in React state.
 */
export type ChatImageRef =
  | { kind: "render"; iteration: number }
  | { kind: "target" };

/** A single chat message displayed in the ChatPanel. */
export interface ChatMessage {
  id: string;
  type: "system" | "user" | "agent" | "error";
  content: string;
  timestamp: number;
  iteration?: number;
  /** Inline image data URL. Avoid for large renders — prefer imageRef. */
  image?: string;
  /** Reference to an image stored elsewhere in state (resolved at render). */
  imageRef?: ChatImageRef;
  queued?: boolean;
}

/**
 * A single event emitted as the agent works. The backend (Phase 2) and the
 * fake source (Phase 1) both speak this shape over an SSE-like stream.
 */
export interface StageEvent {
  stage: Stage;
  /** Loop depth: 0 for the initial codegen, 1..MAX_LOOPS for refinement. */
  iteration: number;
  /** Perceptual error this loop (1 - similarity). Present on COMPARE events. */
  error?: number;
  /**
   * Match score in [0,1] for this loop (1 = perfect match). Present on COMPARE
   * events. In image_grounded mode (when a target image is available and the
   * model is bundled) this is a DETERMINISTIC ONNX CLIP cosine similarity
   * between the render and target embeddings (see
   * backend/app/providers/clip_metric.py); the LLM vision judge still supplies
   * the textual feedback. In prompt_only mode — or when CLIP is unavailable and
   * the metric falls back — this is the LLM judge's perceptual score (see
   * backend/app/providers/evaluator.py).
   */
  similarity?: number;
  /** Cumulative token usage at the time of this event. */
  tokens: number;
  /** Terminal status; only set on the final DONE event. */
  status?: RunStatus;
  /** Dynamic update to the max loop count. */
  maxLoops?: number;
  /** Run identifier assigned by the backend. */
  runId?: string;
  /** Stage-specific data (image data URLs, code text, message, etc.). */
  payload?: {
    targetImage?: string; // data URL — emitted by GENERATE_IMAGE
    render?: string; // data URL — emitted by RENDER
    code?: string; // p5.js source — emitted by GENERATE_CODE / REVISE
    message?: string; // optional human-readable note
    queue_position?: number; // position in the run queue (QUEUED)
    queue_total?: number; // total queued runs (QUEUED)
  };
}

/**
 * The full UI state your hook produces by folding StageEvents together.
 * Components read from this; they never see raw events.
 */
export interface AgentRunState {
  /** Lifecycle of the run as a whole. */
  phase: "idle" | "running" | "paused" | "done" | "queued";
  /** The stage currently executing (null when idle). */
  currentStage: Stage | null;
  /** How the run ended (null until DONE). */
  status: RunStatus;

  /** Unique run identifier for mid-run messaging. */
  runId: string | null;

  /** Current loop depth and the configured ceiling. */
  iteration: number;
  maxLoops: number;

  /** Latest comparison numbers (null before first COMPARE). */
  error: number | null;
  similarity: number | null;
  /** Convergence threshold (error <= this => converged). */
  errorThreshold: number;

  /** Running token total. */
  totalTokens: number;

  /** Latest artifacts. */
  targetImage: string | null;
  currentRender: string | null;
  code: string | null;

  /** Run configuration chosen in the UI. */
  model: ModelId;
  mode: RunMode;

  /** Per-iteration snapshots for the timeline scrubber. */
  iterations: IterationSnapshot[];
  /** Which iteration the user is viewing; null = live / latest. */
  selectedIteration: number | null;
  /**
   * The iteration selected as the final/best result, taken from the terminal
   * DONE event's `iteration` (the backend returns the lowest-error iteration,
   * which on a max_loops/stopped run can be EARLIER than the last). null until
   * a run completes with a real best (not on a client-only `disconnected` or an
   * error terminal). Used to badge the chosen iteration in the timeline.
   */
  bestIteration: number | null;

  /**
   * Recent activity log. Capped to the last MAX_LOG_EVENTS entries and stripped
   * of large base64 image payloads (see stripEventForLog) so it can't balloon
   * across a long animated run.
   */
  log: StageEvent[];

  /** Chat messages for the conversational revision panel. */
  chatMessages: ChatMessage[];

  /** Queue position when waiting for a concurrency slot (null when not queued). */
  queuePosition: number | null;
  /** Total number of queued runs (null when not queued). */
  queueTotal: number | null;
}

/** The default state before any run starts. */
export const INITIAL_STATE: AgentRunState = {
  phase: "idle",
  currentStage: null,
  status: null,
  runId: null,
  iteration: 0,
  maxLoops: 8,
  error: null,
  similarity: null,
  errorThreshold: 0.15,
  totalTokens: 0,
  targetImage: null,
  currentRender: null,
  code: null,
  model: "minimax-m3",
  mode: "prompt_only",
  iterations: [],
  selectedIteration: null,
  bestIteration: null,
  log: [],
  chatMessages: [],
  queuePosition: null,
  queueTotal: null,
};

/** How many recent events to retain in AgentRunState.log. */
export const MAX_LOG_EVENTS = 50;

/** Placeholder kept in the log in place of a stripped image data URL. */
const STRIPPED_IMAGE_MARKER = "[image]";

/**
 * Produce a log-safe copy of an event: large base64 image payloads
 * (targetImage / render) are replaced with a tiny marker that preserves their
 * presence (so `payload.targetImage` stays truthy when an image existed) while
 * dropping the multi-hundred-KB string. Returns the original event untouched
 * when there is nothing large to strip.
 */
export function stripEventForLog(event: StageEvent): StageEvent {
  const p = event.payload;
  if (!p || (p.targetImage === undefined && p.render === undefined)) {
    return event;
  }
  const payload = { ...p };
  if (payload.targetImage) payload.targetImage = STRIPPED_IMAGE_MARKER;
  if (payload.render) payload.render = STRIPPED_IMAGE_MARKER;
  return { ...event, payload };
}
