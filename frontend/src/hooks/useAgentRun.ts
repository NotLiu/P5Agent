// =============================================================================
// useAgentRun — state machine that drives the harness UI.
//
// Folds a stream of StageEvents into AgentRunState. Connects to the real
// backend SSE endpoint via startRealRun.
//
// Returns { state, start, stop, pause, resume, patchState, sendRevision }
// =============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import {
  INITIAL_STATE,
  MAX_LOG_EVENTS,
  stripEventForLog,
  type AgentRunState,
  type ChatMessage,
  type IterationSnapshot,
  type ModelId,
  type RunMode,
  type RunStatus,
  type StageEvent,
} from "../types";
import { startRealRun, type RunConnectionStatus } from "../lib/realEventSource";
import { BACKEND_URL } from "../lib/constants";

export interface StartConfig {
  prompt: string;
  model: ModelId;
  mode: RunMode;
  targetImageDataUrl?: string | null;
}

export interface UseAgentRun {
  state: AgentRunState;
  start: (config: StartConfig) => void;
  /**
   * Continue the current (finished) sketch instead of cold-starting: keeps the
   * chat thread + iteration history, seeds the backend with the current code,
   * and continues iteration numbering forward.
   */
  continueRun: (config: StartConfig) => void;
  /** Clear everything back to INITIAL_STATE for a brand-new sketch. */
  reset: () => void;
  stop: () => void;
  pause: () => void;
  resume: () => void;
  patchState: (patch: Partial<AgentRunState>) => void;
  sendRevision: (message: string) => void;
}

let chatIdCounter = 0;
function nextChatId(): string {
  return `chat-${Date.now()}-${++chatIdCounter}`;
}

/** Format a [0,1] error as a whole-percent string, or "N/A" when absent. */
function formatErrorPct(error: number | undefined): string {
  return typeof error === "number" ? `${Math.round(error * 100)}%` : "N/A";
}

/**
 * Build the terminal chat line that explains WHICH iteration was kept as the
 * headline result. The backend returns the lowest-error iteration, which on a
 * max_loops/stopped run can be earlier than the last — so spell out
 * "kept iteration X of N" to explain why the shown result isn't the last one.
 */
function doneExplanation(
  status: RunStatus,
  best: number,
  last: number,
  errorPct: string,
): string {
  const total = Math.max(best, last);
  switch (status) {
    case "converged":
      return best === total
        ? `Converged on iteration ${best} (error ${errorPct}).`
        : `Converged — kept iteration ${best} of ${total} (lowest error ${errorPct}).`;
    case "stopped":
      return best === total
        ? `Run stopped — kept iteration ${best} (error ${errorPct}). Partial sketch saved.`
        : `Run stopped — kept iteration ${best} of ${total} (lowest error ${errorPct}). Partial sketch saved.`;
    default: // max_loops
      return best === total
        ? `Reached max loops — kept iteration ${best} of ${total} (error ${errorPct}).`
        : `Reached max loops (${total} iterations) — kept iteration ${best} (lowest error ${errorPct}).`;
  }
}

/** Map a StageEvent to a human-readable ChatMessage. */
export function eventToChatMessage(
  event: StageEvent,
  ctx?: { lastIteration?: number },
): ChatMessage | null {
  const base = {
    id: nextChatId(),
    timestamp: Date.now(),
    iteration: event.iteration,
  };

  switch (event.stage) {
    case "GENERATE_IMAGE": {
      const targetImage = event.payload?.targetImage;
      // When a target image is present, show it inline with a label sourced
      // from the backend message; otherwise keep the graceful progress text.
      const content = targetImage
        ? event.payload?.message ?? "Target image"
        : event.payload?.message ?? "Generating target image...";
      return {
        ...base,
        type: "agent",
        content,
        // Reference the run's target image rather than copying the data URL in.
        imageRef: targetImage ? { kind: "target" } : undefined,
      };
    }
    case "GENERATE_CODE":
      return {
        ...base,
        type: "agent",
        // Reflect the backend note so a seeded continuation reads
        // "Continuing from previous sketch" instead of a cold-start label.
        content: event.payload?.message ?? "Drafting initial sketch...",
      };
    case "RENDER":
      return {
        ...base,
        type: "agent",
        content: `Rendering iteration ${event.iteration}...`,
        // Reference the iteration's render rather than copying the data URL in.
        imageRef: event.payload?.render
          ? { kind: "render", iteration: event.iteration }
          : undefined,
      };
    case "COMPARE": {
      const errorPct =
        typeof event.error === "number"
          ? `${(event.error * 100).toFixed(1)}%`
          : "N/A";
      const feedback = event.payload?.message ?? "";
      return {
        ...base,
        type: "agent",
        content: `Evaluating... Error: ${errorPct}${feedback ? `\n${feedback}` : ""}`,
      };
    }
    case "REVISE":
      return {
        ...base,
        type: "agent",
        content: "Revising code based on feedback...",
      };
    case "DONE": {
      const errMsg = event.payload?.message;
      const best = event.iteration;
      const last = Math.max(ctx?.lastIteration ?? best, best);
      const errorPct = formatErrorPct(event.error);
      if (event.status === "disconnected") {
        return {
          ...base,
          type: "error",
          content:
            errMsg ?? "Connection lost — the live stream could not be recovered.",
        };
      }
      if (event.status === "stopped") {
        return {
          ...base,
          type: "system",
          // A stop before any iteration was judged has no "best" to point at.
          content:
            best >= 1
              ? doneExplanation("stopped", best, last, errorPct)
              : "Run stopped — partial sketch saved.",
        };
      }
      if (event.status === "error") {
        return {
          ...base,
          type: "error",
          content: errMsg ?? "Run failed due to a backend error.",
        };
      }
      // A backend error surfaces here with a payload message but no real best
      // iteration (iteration=0); show it as an error rather than an explanation.
      if (errMsg) {
        return { ...base, type: "error", content: `Error: ${errMsg}` };
      }
      return {
        ...base,
        type: "system",
        content: doneExplanation(event.status ?? "max_loops", best, last, errorPct),
      };
    }
    case "PAUSED":
      return {
        ...base,
        type: "system",
        content: "Run paused — waiting for your revision...",
      };
    case "RESUMED":
      return {
        ...base,
        type: "system",
        content: "Run resumed with your revision.",
      };
    case "REVISION_QUEUED":
      return null; // user messages are added by sendRevision
    case "QUEUED":
      return {
        ...base,
        type: "system",
        content: `You're in the queue — position ${event.payload?.queue_position ?? "?"} of ${event.payload?.queue_total ?? "?"}. Your run will start when a slot opens up.`,
      };
    case "QUEUE_CLEARED":
      return {
        ...base,
        type: "system",
        content: "Queue cleared — your run is starting!",
      };
    default:
      return null;
  }
}

/**
 * Pick the lowest-error judged iteration, mirroring the backend's best-so-far
 * selection. Used when the user stops locally and we abort the stream before
 * the backend's terminal DONE (which would otherwise carry the best index)
 * reaches us, so the UI can still badge/explain the kept iteration.
 */
function selectBestSnapshot(
  snapshots: IterationSnapshot[],
): IterationSnapshot | null {
  let best: IterationSnapshot | null = null;
  for (const s of snapshots) {
    if (s.code != null && s.error != null && (best == null || s.error < best.error!)) {
      best = s;
    }
  }
  return best;
}

/** Upsert a snapshot field for the given iteration, returning a new array. */
function upsertSnapshot(
  snapshots: IterationSnapshot[],
  iteration: number,
  patch: Partial<Omit<IterationSnapshot, "iteration">>,
): IterationSnapshot[] {
  const copy = [...snapshots];
  const idx = copy.findIndex((s) => s.iteration === iteration);
  if (idx >= 0) {
    copy[idx] = { ...copy[idx], ...patch };
  } else {
    copy.push({ iteration, code: null, render: null, error: null, ...patch });
  }
  return copy;
}

/** Fold a single StageEvent into the next AgentRunState. */
function applyEvent(prev: AgentRunState, event: StageEvent): AgentRunState {
  const next: AgentRunState = {
    ...prev,
    currentStage: event.stage,
    iteration: event.iteration,
    totalTokens: event.tokens,
    // Keep only the most recent events and strip large base64 image payloads so
    // the log can't accumulate tens of MB over a long animated run.
    log: [...prev.log, stripEventForLog(event)].slice(-MAX_LOG_EVENTS),
  };

  // Dynamic maxLoops update from any event
  if (typeof event.maxLoops === "number") {
    next.maxLoops = event.maxLoops;
  }

  // Track runId if present
  if (event.runId) {
    next.runId = event.runId;
  }

  // The last/highest iteration reached so far (the terminal DONE event reports
  // the BEST iteration as `event.iteration`, which can be earlier, so derive the
  // run's true length from the snapshots + the pre-DONE iteration counter).
  const lastIteration = prev.iterations.reduce(
    (max, s) => Math.max(max, s.iteration),
    prev.iteration,
  );

  // Map event to chat message
  const chatMsg = eventToChatMessage(event, { lastIteration });
  if (chatMsg) {
    next.chatMessages = [...prev.chatMessages, chatMsg];
  }

  const p = event.payload;
  switch (event.stage) {
    case "GENERATE_IMAGE":
      if (p?.targetImage) next.targetImage = p.targetImage;
      break;
    case "GENERATE_CODE":
      if (p?.code) {
        next.code = p.code;
        next.iterations = upsertSnapshot(prev.iterations, event.iteration, { code: p.code });
      }
      break;
    case "RENDER":
      if (p?.render) {
        next.currentRender = p.render;
        // Attribute the code that actually produced this render to the same
        // iteration. The working code (`prev.code`) is what was just rendered;
        // a later REVISE swaps in the code for the *next* render, so it must
        // not overwrite this iteration's code.
        next.iterations = upsertSnapshot(
          next.iterations.length ? next.iterations : prev.iterations,
          event.iteration,
          { render: p.render, code: prev.code },
        );
      }
      break;
    case "COMPARE":
      if (typeof event.error === "number") {
        next.error = event.error;
        next.iterations = upsertSnapshot(
          next.iterations.length ? next.iterations : prev.iterations,
          event.iteration,
          { error: event.error },
        );
      }
      if (typeof event.similarity === "number") next.similarity = event.similarity;
      break;
    case "REVISE":
      if (p?.code) {
        // This is the code for the NEXT render, so only advance the working
        // code. It gets attributed to its own iteration on the following
        // RENDER; writing it into this iteration's snapshot would shift every
        // iteration's code one step ahead of the image it produced.
        next.code = p.code;
      }
      break;
    case "PAUSED":
      next.phase = "paused";
      break;
    case "RESUMED":
      next.phase = "running";
      break;
    case "REVISION_QUEUED":
      break;
    case "QUEUED":
      next.phase = "queued";
      next.queuePosition = event.payload?.queue_position ?? null;
      next.queueTotal = event.payload?.queue_total ?? null;
      break;
    case "QUEUE_CLEARED":
      next.phase = "running";
      next.queuePosition = null;
      next.queueTotal = null;
      break;
    case "DONE":
      next.phase = "done";
      next.status = event.status ?? null;
      if (typeof event.error === "number") next.error = event.error;
      // The terminal event carries the best-so-far code/render, which can differ
      // from the last iteration's; reflect it so the editor matches what is saved.
      if (p?.code) next.code = p.code;
      if (p?.render) next.currentRender = p.render;
      // Record which iteration was selected as the best/final result so the
      // timeline can badge it. `disconnected` is a client-only terminal with no
      // real best, and a backend error surfaces as iteration 0; skip both.
      if (
        event.status !== "disconnected" &&
        !event.payload?.message?.startsWith("Backend error") &&
        event.iteration >= 1
      ) {
        next.bestIteration = event.iteration;
      }
      break;
  }

  return next;
}

export function useAgentRun(): UseAgentRun {
  const [state, setState] = useState<AgentRunState>(INITIAL_STATE);

  // Always-fresh mirror of state so callbacks can read the latest snapshot
  // (e.g. continueRun needs the current code + iteration count) without stale
  // closures.
  const stateRef = useRef(state);
  stateRef.current = state;

  const stopRef = useRef<null | (() => void)>(null);
  const runIdRef = useRef<string | null>(null);
  // Revisions the user sent before the backend assigned a runId. Buffered here
  // and flushed once runId arrives, so an early revision isn't dropped forever.
  const pendingRevisionsRef = useRef<{ id: string; message: string }[]>([]);
  // Added to every incoming event's iteration during a continuation so the
  // seeded run's iterations continue forward from the previous run's last
  // iteration (no collision with preserved history). 0 for a cold run.
  const iterationOffsetRef = useRef(0);

  // POST a revision to the run and reconcile the message's queued state.
  const postRevision = useCallback(
    (runId: string, message: string, msgId: string) => {
      const token = localStorage.getItem("p5agent_token");
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      fetch(`${BACKEND_URL}/api/run/${runId}/message`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message }),
      })
        .then((resp) => {
          if (!resp.ok) throw new Error(`Server responded ${resp.status}`);
          setState((prev) => ({
            ...prev,
            chatMessages: prev.chatMessages.map((m) =>
              m.id === msgId ? { ...m, queued: false } : m,
            ),
          }));
        })
        .catch(() => {
          setState((prev) => ({
            ...prev,
            chatMessages: [
              ...prev.chatMessages,
              {
                id: nextChatId(),
                type: "error" as const,
                content: "Failed to send revision. Try again.",
                timestamp: Date.now(),
              },
            ],
          }));
        });
    },
    [],
  );

  // Surface SSE reconnect lifecycle as chat messages so the user can see the run
  // recovering from a transient drop rather than it silently freezing.
  const onConnectionStatus = useCallback((status: RunConnectionStatus) => {
    const content =
      status.kind === "reconnecting"
        ? `Connection lost — reconnecting (attempt ${status.attempt}/${status.max})…`
        : "Reconnected — resuming the run.";
    setState((prev) => ({
      ...prev,
      chatMessages: [
        ...prev.chatMessages,
        {
          id: nextChatId(),
          type: "system" as const,
          content,
          timestamp: Date.now(),
        },
      ],
    }));
  }, []);

  // Build the per-run event handler. `offset` shifts incoming iteration numbers
  // forward for a continuation so they don't collide with preserved history.
  const makeOnEvent = useCallback(
    (offset: number) => (event: StageEvent) => {
      const e = offset
        ? { ...event, iteration: event.iteration + offset }
        : event;
      setState((prev) => applyEvent(prev, e));
      // The moment runId becomes known, flush any revisions buffered before it.
      if (event.runId && !runIdRef.current) {
        runIdRef.current = event.runId;
        const pending = pendingRevisionsRef.current;
        pendingRevisionsRef.current = [];
        for (const p of pending) postRevision(event.runId, p.message, p.id);
      }
    },
    [postRevision],
  );

  const start = useCallback((config: StartConfig) => {
    stopRef.current?.();
    runIdRef.current = null;
    pendingRevisionsRef.current = [];
    iterationOffsetRef.current = 0;
    setState({
      ...INITIAL_STATE,
      phase: "running",
      model: config.model,
      mode: config.mode,
      chatMessages: [
        {
          id: nextChatId(),
          type: "user",
          content: config.prompt,
          timestamp: Date.now(),
        },
      ],
    });
    stopRef.current = startRealRun(config, makeOnEvent(0), { onConnectionStatus });
  }, [makeOnEvent, onConnectionStatus]);

  // Continue the finished sketch: keep chat + iterations, seed the backend with
  // the current code, judge against the ORIGINAL prompt, and continue iteration
  // numbering forward from the last iteration.
  const continueRun = useCallback((config: StartConfig) => {
    stopRef.current?.();
    runIdRef.current = null;
    pendingRevisionsRef.current = [];

    const prev = stateRef.current;
    const existingMax = prev.iterations.reduce(
      (max, s) => Math.max(max, s.iteration),
      prev.iteration,
    );
    iterationOffsetRef.current = existingMax;
    const seedCode = prev.code;
    // The evolved sketch description: all prior user prompts (original +
    // earlier continuations). The backend combines this with the new prompt so
    // the evaluator judges against the accumulated intent and additive edits
    // aren't reverted as clutter.
    const priorPrompts = prev.chatMessages
      .filter((m) => m.type === "user")
      .map((m) => m.content);
    const basePrompt = priorPrompts.length ? priorPrompts.join("\n") : config.prompt;

    setState((p) => ({
      ...p,
      phase: "running",
      currentStage: null,
      status: null,
      runId: null,
      selectedIteration: null,
      bestIteration: null,
      error: null,
      similarity: null,
      queuePosition: null,
      queueTotal: null,
      model: config.model,
      mode: config.mode,
      chatMessages: [
        ...p.chatMessages,
        {
          id: nextChatId(),
          type: "user",
          content: config.prompt,
          timestamp: Date.now(),
        },
      ],
    }));

    stopRef.current = startRealRun(
      {
        prompt: config.prompt,
        model: config.model,
        mode: config.mode,
        seedCode,
        basePrompt,
      },
      makeOnEvent(existingMax),
      { onConnectionStatus },
    );
  }, [makeOnEvent, onConnectionStatus]);

  const reset = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    runIdRef.current = null;
    pendingRevisionsRef.current = [];
    iterationOffsetRef.current = 0;
    setState(INITIAL_STATE);
  }, []);

  // Poll queue position while the run is queued, updating state every 3s.
  useEffect(() => {
    if (state.phase !== "queued" || !state.runId) return;
    const interval = setInterval(async () => {
      try {
        const resp = await fetch(`${BACKEND_URL}/api/run/${state.runId}/queue-position`);
        if (resp.ok) {
          const data = await resp.json();
          if (data.is_queued) {
            setState((prev) => ({
              ...prev,
              queuePosition: data.position,
              queueTotal: data.total,
            }));
          }
        }
      } catch {
        // Polling failure is non-fatal; next tick retries.
      }
    }, 3000);
    return () => clearInterval(interval);
  }, [state.phase, state.runId]);

  const stop = useCallback(() => {
    // Tell the backend to halt the prompting loop immediately (token-saving),
    // THEN abort the local stream. If runId isn't known yet, just abort locally.
    const currentRunId = runIdRef.current;
    if (currentRunId) {
      const token = localStorage.getItem("p5agent_token");
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;
      fetch(`${BACKEND_URL}/api/run/${currentRunId}/stop`, {
        method: "POST",
        headers,
      }).catch(() => {});
    }
    stopRef.current?.();
    stopRef.current = null;
    setState((prev) => {
      const wasActive = prev.phase === "running" || prev.phase === "paused" || prev.phase === "queued";
      if (!wasActive) return prev;
      // We abort the stream above, so the backend's terminal DONE (carrying the
      // best index) won't reach us; replicate its best-so-far selection locally
      // so the kept iteration is still badged and explained.
      const best = selectBestSnapshot(prev.iterations);
      const lastIteration = prev.iterations.reduce(
        (max, s) => Math.max(max, s.iteration),
        prev.iteration,
      );
      if (!best) {
        return {
          ...prev,
          phase: "done",
          status: "stopped",
          chatMessages: [
            ...prev.chatMessages,
            {
              id: nextChatId(),
              type: "system" as const,
              content: "Run stopped — partial sketch saved.",
              timestamp: Date.now(),
            },
          ],
        };
      }
      return {
        ...prev,
        phase: "done",
        status: "stopped",
        bestIteration: best.iteration,
        iteration: best.iteration,
        error: best.error,
        code: best.code ?? prev.code,
        currentRender: best.render ?? prev.currentRender,
        chatMessages: [
          ...prev.chatMessages,
          {
            id: nextChatId(),
            type: "system" as const,
            content: doneExplanation(
              "stopped",
              best.iteration,
              lastIteration,
              formatErrorPct(best.error ?? undefined),
            ),
            timestamp: Date.now(),
            iteration: best.iteration,
          },
        ],
      };
    });
  }, []);

  const pause = useCallback(() => {
    setState((prev) => {
      if (prev.phase !== "running" || !prev.runId) return prev;
      fetch(`${BACKEND_URL}/api/run/${prev.runId}/pause`, { method: "POST" }).catch(() => {});
      return { ...prev, phase: "paused" };
    });
  }, []);

  const resume = useCallback(() => {
    setState((prev) => {
      if (prev.phase !== "paused" || !prev.runId) return prev;
      fetch(`${BACKEND_URL}/api/run/${prev.runId}/resume`, { method: "POST" }).catch(() => {});
      return { ...prev, phase: "running" };
    });
  }, []);

  const patchState = useCallback((patch: Partial<AgentRunState>) => {
    setState((prev) => ({ ...prev, ...patch }));
  }, []);

  const sendRevision = useCallback(
    (message: string) => {
      const currentRunId = runIdRef.current;

      const userMsg: ChatMessage = {
        id: nextChatId(),
        type: "user",
        content: message,
        timestamp: Date.now(),
        queued: true,
      };
      setState((prev) => ({
        ...prev,
        chatMessages: [...prev.chatMessages, userMsg],
      }));

      if (!currentRunId) {
        // runId not known yet — buffer and flush when the run starts.
        pendingRevisionsRef.current.push({ id: userMsg.id, message });
        return;
      }

      postRevision(currentRunId, message, userMsg.id);
    },
    [postRevision],
  );

  // Fire-and-forget stop signal to the backend. Uses `sendBeacon` (reliable
  // during page teardown) with a `fetch` + `keepalive` fallback. Called on both
  // component unmount (React navigation) and `beforeunload` (tab/window close).
  const beaconStop = useCallback(() => {
    const id = runIdRef.current;
    if (!id) return;
    const url = `${BACKEND_URL}/api/run/${id}/stop`;
    if (navigator.sendBeacon) {
      const blob = new Blob([JSON.stringify({})], { type: "application/json" });
      if (!navigator.sendBeacon(url, blob)) {
        fetch(url, { method: "POST", keepalive: true }).catch(() => {});
      }
    } else {
      fetch(url, { method: "POST", keepalive: true }).catch(() => {});
    }
  }, []);

  // Stop the backend run when the browser tab/window is closed. React unmount
  // doesn't fire on tab close, so this is the only way to catch that case.
  useEffect(() => {
    const onBeforeUnload = () => beaconStop();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [beaconStop]);

  // Clean up an in-flight stream if the component unmounts (e.g. the user
  // navigates to a different page within the SPA). Tell the backend to halt the
  // run so it doesn't keep burning LLM tokens and Chromium resources.
  useEffect(() => () => {
    beaconStop();
    stopRef.current?.();
  }, [beaconStop]);

  return { state, start, continueRun, reset, stop, pause, resume, patchState, sendRevision };
}
