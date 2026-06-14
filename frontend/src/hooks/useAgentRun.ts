// =============================================================================
// useAgentRun  —  *** YOUR IMPLEMENTATION GOES HERE (Phase 1 learning task) ***
//
// This hook is the "brain" of the harness UI: the STATE MACHINE that turns a
// stream of `StageEvent`s into the `AgentRunState` that every component renders.
//
// Right now it is a STUB: it returns INITIAL_STATE and a no-op `start`. The UI
// will compile and render an idle dashboard, but nothing will move until you
// implement the event handling below.
//
// -----------------------------------------------------------------------------
// WHAT YOU'RE LEARNING
// -----------------------------------------------------------------------------
// A real agent harness is, at its core, a loop that emits events ("I generated
// an image", "I rendered", "the error is 34%", "I'm revising") and a UI that
// reflects that stream of events as state. By writing the reducer yourself you
// learn exactly how an agent's progress maps onto an observable UI.
//
// -----------------------------------------------------------------------------
// YOUR TASK
// -----------------------------------------------------------------------------
// 1. Hold `AgentRunState` in React state (useReducer is recommended; useState
//    works too). Start from INITIAL_STATE.
//
// 2. Implement `start(config)`:
//      - reset state to a "running" run using the chosen model + mode
//      - call `startFakeRun(config, onEvent)` from ../lib/fakeEventSource
//      - keep the returned `stop` function so you can cancel (see `stop()` and
//        cleanup on unmount)
//
// 3. Implement the reducer / event handler `applyEvent(state, event)`:
//      Map each StageEvent onto state. Suggested handling per `event.stage`:
//
//      "GENERATE_IMAGE": set targetImage from payload, currentStage, tokens
//      "GENERATE_CODE":  set code from payload, currentStage, iteration=0, tokens
//      "RENDER":         set currentRender from payload, currentStage, iteration
//      "COMPARE":        set error, similarity, tokens, currentStage, iteration
//      "REVISE":         set code from payload, currentStage, iteration, tokens
//      "DONE":           phase="done", status=event.status, final error/tokens
//
//      Always update `totalTokens` from `event.tokens` (it is cumulative).
//      Optionally append every event to `state.log` for an activity feed.
//
// 4. Implement `stop()`: call the saved stop fn and set phase back to "idle"
//    (or "done"), and make sure you clean up on unmount via useEffect.
//
// -----------------------------------------------------------------------------
// CONTRACT (don't change these names — components depend on them)
// -----------------------------------------------------------------------------
//   returns { state, start, stop }
//   start: (config: { model: ModelId; mode: RunMode }) => void
//   stop:  () => void
// =============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import {
  INITIAL_STATE,
  type AgentRunState,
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

  const p = event.payload;
  switch (event.stage) {
    case "GENERATE_IMAGE":
      if (p?.targetImage) next.targetImage = p.targetImage;
      break;
    case "GENERATE_CODE":
      if (p?.code) next.code = p.code;
      break;
    case "RENDER":
      if (p?.render) next.currentRender = p.render;
      break;
    case "COMPARE":
      if (typeof event.error === "number") next.error = event.error;
      if (typeof event.similarity === "number") next.similarity = event.similarity;
      break;
    case "REVISE":
      if (p?.code) next.code = p.code;
      break;
    case "DONE":
      next.phase = "done";
      next.status = event.status ?? null;
      if (typeof event.error === "number") next.error = event.error;
      break;
  }

  return next;
}

export function useAgentRun(): UseAgentRun {
  // The single source of truth the whole UI renders from.
  const [state, setState] = useState<AgentRunState>(INITIAL_STATE);

  // Holds the cancel function returned by startRealRun so we can stop a run.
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
      phase: prev.phase === "running" ? "idle" : prev.phase,
    }));
  }, []);

  // Clean up an in-flight stream if the component unmounts.
  useEffect(() => () => stopRef.current?.(), []);

  return { state, start, stop };
}
