// =============================================================================
// useMockAgentRun — drop-in replacement for useAgentRun using timed mock events.
//
// Simulates a full agent run including pause/resume and dynamic maxLoops:
//   - At iteration 3: auto-pause for 2 seconds, then resume
//   - At iteration 4: simulate user revision → maxLoops increases from 5 to 7
//
// Toggle via ?mock=true URL param or VITE_USE_MOCK_AGENT=true env var.
// =============================================================================

import { useCallback, useRef, useState } from "react";
import {
  INITIAL_STATE,
  MAX_LOG_EVENTS,
  stripEventForLog,
  type AgentRunState,
  type ChatMessage,
  type StageEvent,
} from "../types";
import { eventToChatMessage, type StartConfig, type UseAgentRun } from "./useAgentRun";

function makeEvents(config: StartConfig): StageEvent[] {
  const events: StageEvent[] = [];
  let tokens = 0;
  const runId = `mock-${Date.now()}`;

  // Pre-loop stages
  tokens += 200;
  events.push({
    stage: "GENERATE_IMAGE",
    iteration: 0,
    tokens,
    runId,
    payload: { targetImage: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><rect fill='%23336' width='200' height='200'/><circle cx='100' cy='60' r='40' fill='%23fa0'/></svg>" },
  });

  tokens += 800;
  events.push({
    stage: "GENERATE_CODE",
    iteration: 0,
    tokens,
    payload: {
      code: `// Mock p5.js code for: ${config.prompt}\nfunction setup() {\n  createCanvas(400, 400);\n}\nfunction draw() {\n  background(20, 20, 50);\n  fill(255, 200, 0);\n  ellipse(200, 100, 80, 80);\n}`,
    },
  });

  // Iterations 1-7 (maxLoops starts at 5, increases to 7 at iteration 4)
  for (let i = 1; i <= 7; i++) {
    tokens += 100;
    events.push({
      stage: "RENDER",
      iteration: i,
      tokens,
      payload: { render: `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><rect fill='%23224' width='200' height='200'/><circle cx='100' cy='${70 - i * 3}' r='${35 + i * 2}' fill='%23fa0' opacity='${0.6 + i * 0.05}'/></svg>` },
    });

    const errorVal = Math.max(0.05, 0.45 - i * 0.06);
    tokens += 50;
    events.push({
      stage: "COMPARE",
      iteration: i,
      tokens,
      error: errorVal,
      similarity: 1 - errorVal,
    });

    // At iteration 3: inject PAUSED then RESUMED
    if (i === 3) {
      events.push({ stage: "PAUSED", iteration: i, tokens });
      events.push({ stage: "RESUMED", iteration: i, tokens });
    }

    // At iteration 4: simulate revision with maxLoops bump
    if (i === 4) {
      events.push({
        stage: "REVISION_QUEUED",
        iteration: i,
        tokens,
        maxLoops: 7,
      });
    }

    tokens += 400;
    events.push({
      stage: "REVISE",
      iteration: i,
      tokens,
      payload: {
        code: `// Revised iteration ${i}\nfunction setup() {\n  createCanvas(400, 400);\n}\nfunction draw() {\n  background(20, 20, 50);\n  fill(255, ${180 + i * 10}, 0);\n  ellipse(200, ${100 - i * 5}, ${80 + i * 5}, ${80 + i * 5});\n}`,
      },
    });
  }

  // Final DONE
  events.push({
    stage: "DONE",
    iteration: 7,
    tokens,
    status: "converged",
    error: 0.05,
  });

  return events;
}

function applyMockEvent(prev: AgentRunState, event: StageEvent): AgentRunState {
  const next: AgentRunState = {
    ...prev,
    currentStage: event.stage,
    iteration: event.iteration,
    totalTokens: event.tokens,
    log: [...prev.log, stripEventForLog(event)].slice(-MAX_LOG_EVENTS),
  };

  if (typeof event.maxLoops === "number") next.maxLoops = event.maxLoops;
  if (event.runId) next.runId = event.runId;

  const lastIteration = prev.iterations.reduce(
    (max, s) => Math.max(max, s.iteration),
    prev.iteration,
  );

  // Mirror the real hook: map events to chat messages so the ChatPanel shows
  // agent progress (including the GENERATE_IMAGE target image) in mock mode.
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
        next.iterations = upsert(prev.iterations, event.iteration, { code: p.code });
      }
      break;
    case "RENDER":
      if (p?.render) {
        next.currentRender = p.render;
        // Attribute the code that actually produced this render to the same
        // iteration (see useAgentRun.ts for the rationale).
        next.iterations = upsert(prev.iterations, event.iteration, {
          render: p.render,
          code: prev.code,
        });
      }
      break;
    case "COMPARE":
      if (typeof event.error === "number") {
        next.error = event.error;
        next.iterations = upsert(prev.iterations, event.iteration, { error: event.error });
      }
      if (typeof event.similarity === "number") next.similarity = event.similarity;
      break;
    case "REVISE":
      if (p?.code) {
        // Code for the NEXT render; only advance the working code (see
        // useAgentRun.ts). Attributed to its iteration on the following RENDER.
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
    case "DONE":
      next.phase = "done";
      next.status = event.status ?? null;
      if (typeof event.error === "number") next.error = event.error;
      if (event.iteration >= 1) next.bestIteration = event.iteration;
      break;
  }
  return next;
}

function upsert(
  snapshots: AgentRunState["iterations"],
  iteration: number,
  patch: Partial<Omit<AgentRunState["iterations"][0], "iteration">>,
) {
  const copy = [...snapshots];
  const idx = copy.findIndex((s) => s.iteration === iteration);
  if (idx >= 0) {
    copy[idx] = { ...copy[idx], ...patch };
  } else {
    copy.push({ iteration, code: null, render: null, error: null, ...patch });
  }
  return copy;
}

export function useMockAgentRun(): UseAgentRun {
  const [state, setState] = useState<AgentRunState>(INITIAL_STATE);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const cancelledRef = useRef(false);

  const clearTimers = useCallback(() => {
    cancelledRef.current = true;
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  }, []);

  const start = useCallback((config: StartConfig) => {
    clearTimers();
    cancelledRef.current = false;

    setState({
      ...INITIAL_STATE,
      phase: "running",
      model: config.model,
      mode: config.mode,
    });

    const events = makeEvents(config);
    let delay = 0;

    for (const event of events) {
      // Add extra delay for pause simulation
      if (event.stage === "PAUSED") {
        delay += 400;
        const d = delay;
        timersRef.current.push(
          setTimeout(() => {
            if (!cancelledRef.current) {
              setState((prev) => applyMockEvent(prev, event));
            }
          }, d),
        );
        delay += 2000; // 2-second pause
        continue;
      }
      if (event.stage === "RESUMED") {
        const d = delay;
        timersRef.current.push(
          setTimeout(() => {
            if (!cancelledRef.current) {
              setState((prev) => applyMockEvent(prev, event));
            }
          }, d),
        );
        delay += 200;
        continue;
      }

      delay += 400 + Math.random() * 300;
      const d = delay;
      timersRef.current.push(
        setTimeout(() => {
          if (!cancelledRef.current) {
            setState((prev) => applyMockEvent(prev, event));
          }
        }, d),
      );
    }
  }, [clearTimers]);

  // Mock continuation: keep the chat thread and re-run the mock sequence
  // without wiping history, appending the new prompt as a user message.
  const continueRun = useCallback((config: StartConfig) => {
    clearTimers();
    cancelledRef.current = false;

    setState((prev) => ({
      ...prev,
      phase: "running",
      status: null,
      model: config.model,
      mode: config.mode,
      chatMessages: [
        ...prev.chatMessages,
        {
          id: `mock-chat-${Date.now()}`,
          type: "user",
          content: config.prompt,
          timestamp: Date.now(),
        },
      ],
    }));
  }, [clearTimers]);

  const reset = useCallback(() => {
    clearTimers();
    setState(INITIAL_STATE);
  }, [clearTimers]);

  const stop = useCallback(() => {
    clearTimers();
    setState((prev) => ({
      ...prev,
      phase: prev.phase === "running" || prev.phase === "paused" ? "idle" : prev.phase,
    }));
  }, [clearTimers]);

  const pause = useCallback(() => {
    setState((prev) => {
      if (prev.phase !== "running") return prev;
      return { ...prev, phase: "paused" };
    });
  }, []);

  const resume = useCallback(() => {
    setState((prev) => {
      if (prev.phase !== "paused") return prev;
      return { ...prev, phase: "running" };
    });
  }, []);

  const patchState = useCallback((patch: Partial<AgentRunState>) => {
    setState((prev) => ({ ...prev, ...patch }));
  }, []);

  const sendRevision = useCallback((message: string) => {
    const userMsg: ChatMessage = {
      id: `mock-chat-${Date.now()}`,
      type: "user",
      content: message,
      timestamp: Date.now(),
      queued: false,
    };
    setState((prev) => ({
      ...prev,
      chatMessages: [...prev.chatMessages, userMsg],
    }));
  }, []);

  return { state, start, continueRun, reset, stop, pause, resume, patchState, sendRevision };
}

/** Check if mock mode is active via URL param or env var. */
export function isMockMode(): boolean {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    if (params.get("mock") === "true") return true;
  }
  return import.meta.env.VITE_USE_MOCK_AGENT === "true";
}
