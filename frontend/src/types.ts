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
  | "COMPARE" // CLIP(render) vs CLIP(target) -> error
  | "REVISE" // feed error + render back, rewrite code
  | "DONE" // terminal
  | "PAUSED" // user-initiated pause for revision
  | "RESUMED" // resumed after revision
  | "REVISION_QUEUED"; // user revision message queued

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
};

/** How a run ended. `null` while still running / idle. */
export type RunStatus = "converged" | "max_loops" | null;

/** Point-in-time snapshot of a single iteration's artifacts. */
export interface IterationSnapshot {
  iteration: number;
  code: string | null;
  render: string | null;
  error: number | null;
}

/** Which Claude model tier drives codegen/revision. */
export type ModelId = "claude-opus" | "claude-sonnet" | "claude-haiku";

/** image_grounded = generate a target image; prompt_only = skip it. */
export type RunMode = "image_grounded" | "prompt_only";

/** A single chat message displayed in the ChatPanel. */
export interface ChatMessage {
  id: string;
  type: "system" | "user" | "agent" | "error";
  content: string;
  timestamp: number;
  iteration?: number;
  image?: string;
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
  /** CLIP cosine similarity this loop. Present on COMPARE events. */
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
  };
}

/**
 * The full UI state your hook produces by folding StageEvents together.
 * Components read from this; they never see raw events.
 */
export interface AgentRunState {
  /** Lifecycle of the run as a whole. */
  phase: "idle" | "running" | "paused" | "done";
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

  /** Optional: append events here if you want a scrolling activity log. */
  log: StageEvent[];

  /** Chat messages for the conversational revision panel. */
  chatMessages: ChatMessage[];
}

/** Response from POST /api/generate */
export interface GenerateResponse {
  code: string;
  tokens: number;
  target_image?: string;
}

/** Response from POST /api/evaluate */
export interface EvaluateResponse {
  error: number;
  similarity: number;
  feedback: string;
  tokens: number;
}

/** Response from POST /api/revise */
export interface ReviseResponse {
  code: string;
  tokens: number;
}

/** The default state before any run starts. */
export const INITIAL_STATE: AgentRunState = {
  phase: "idle",
  currentStage: null,
  status: null,
  runId: null,
  iteration: 0,
  maxLoops: 5,
  error: null,
  similarity: null,
  errorThreshold: 0.2,
  totalTokens: 0,
  targetImage: null,
  currentRender: null,
  code: null,
  model: "claude-sonnet",
  mode: "image_grounded",
  iterations: [],
  selectedIteration: null,
  log: [],
  chatMessages: [],
};
