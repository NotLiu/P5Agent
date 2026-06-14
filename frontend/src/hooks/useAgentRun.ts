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

import { useCallback, useRef, useState } from "react";
import {
  INITIAL_STATE,
  type AgentRunState,
  type ModelId,
  type RunMode,
  type StageEvent,
} from "../types";
// import { startFakeRun } from "../lib/fakeEventSource";

export interface StartConfig {
  model: ModelId;
  mode: RunMode;
}

export interface UseAgentRun {
  state: AgentRunState;
  start: (config: StartConfig) => void;
  stop: () => void;
}

/**
 * STUB — replace the body with your state machine.
 *
 * The pieces below (state holder + stopRef) are wired up for you; the TODOs are
 * the logic you implement. Everything compiles as-is so the UI renders idle.
 */
export function useAgentRun(): UseAgentRun {
  // The single source of truth the whole UI renders from.
  const [state, setState] = useState<AgentRunState>(INITIAL_STATE);

  // Holds the cancel function returned by startFakeRun so you can stop a run.
  const stopRef = useRef<null | (() => void)>(null);

  // TODO: write the reducer that folds one event into the next state.
  // function applyEvent(prev: AgentRunState, event: StageEvent): AgentRunState { ... }

  const start = useCallback((_config: StartConfig) => {
    // TODO:
    // 1. setState to a fresh "running" state (use _config.model / _config.mode).
    // 2. stopRef.current = startFakeRun(_config, (event) => {
    //      setState((prev) => applyEvent(prev, event));
    //    });
    console.warn("useAgentRun.start is not implemented yet — see TODOs.");
  }, []);

  const stop = useCallback(() => {
    // TODO: call stopRef.current?.(), clear it, and update phase.
    stopRef.current?.();
    stopRef.current = null;
  }, []);

  return { state, start, stop };
}
