// =============================================================================
// useAgentRun — state machine that drives the harness UI.
//
// Folds a stream of StageEvents into AgentRunState. Connects to the real
// backend SSE endpoint via startRealRun.
//
// Returns { state, start, stop, patchState }
// =============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import {
  INITIAL_STATE,
  type AgentRunState,
  type IterationSnapshot,
  type ModelId,
  type RunMode,
  type StageEvent,
} from "../types";
import { startRealRun } from "../lib/realEventSource";

export interface StartConfig {
  prompt: string;
  model: ModelId;
  mode: RunMode;
}

export interface UseAgentRun {
  state: AgentRunState;
  start: (config: StartConfig) => void;
  stop: () => void;
  pause: () => void;
  resume: () => void;
  patchState: (patch: Partial<AgentRunState>) => void;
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
    log: [...prev.log, event],
  };

  // Dynamic maxLoops update from any event
  if (typeof event.maxLoops === "number") {
    next.maxLoops = event.maxLoops;
  }

  // Track runId if present
  if (event.runId) {
    next.runId = event.runId;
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
        next.iterations = upsertSnapshot(
          next.iterations.length ? next.iterations : prev.iterations,
          event.iteration,
          { render: p.render },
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
        next.code = p.code;
        next.iterations = upsertSnapshot(
          next.iterations.length ? next.iterations : prev.iterations,
          event.iteration,
          { code: p.code },
        );
      }
      break;
    case "PAUSED":
      next.phase = "paused";
      break;
    case "RESUMED":
      next.phase = "running";
      break;
    case "REVISION_QUEUED":
      // Keep current phase; Group 2 will handle chat display
      break;
    case "DONE":
      next.phase = "done";
      next.status = event.status ?? null;
      if (typeof event.error === "number") next.error = event.error;
      break;
  }

  return next;
}

const BACKEND_URL =
  (import.meta.env.VITE_BACKEND_URL as string | undefined) ?? "http://localhost:8000";

export function useAgentRun(): UseAgentRun {
  const [state, setState] = useState<AgentRunState>(INITIAL_STATE);

  const stopRef = useRef<null | (() => void)>(null);

  const start = useCallback((config: StartConfig) => {
    stopRef.current?.();
    setState({
      ...INITIAL_STATE,
      phase: "running",
      model: config.model,
      mode: config.mode,
    });
    stopRef.current = startRealRun(config, (event) => {
      setState((prev) => applyEvent(prev, event));
    });
  }, []);

  const stop = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    setState((prev) => ({
      ...prev,
      phase: prev.phase === "running" || prev.phase === "paused" ? "idle" : prev.phase,
    }));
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

  // Clean up an in-flight stream if the component unmounts.
  useEffect(() => () => stopRef.current?.(), []);

  return { state, start, stop, pause, resume, patchState };
}
