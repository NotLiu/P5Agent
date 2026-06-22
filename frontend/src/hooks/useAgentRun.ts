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

/** Map a StageEvent to a human-readable ChatMessage. */
export function eventToChatMessage(event: StageEvent): ChatMessage | null {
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
        content: "Drafting initial sketch...",
      };
    case "RENDER":
      return {
        ...base,
        type: "agent",
        content: `Rendering iteration ${event.iteration + 1}...`,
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
      if (event.status === "stopped") {
        return {
          ...base,
          type: "system",
          content: "Run stopped — partial sketch saved.",
        };
      }
      if (event.status === "disconnected") {
        return {
          ...base,
          type: "error",
          content:
            errMsg ?? "Connection lost — the live stream could not be recovered.",
        };
      }
      const statusText = event.status === "converged" ? "converged" : "max_loops";
      return {
        ...base,
        type: errMsg ? "error" : "system",
        content: errMsg
          ? `Error: ${errMsg}`
          : `Done! Status: ${statusText}`,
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
    default:
      return null;
  }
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

  // Map event to chat message
  const chatMsg = eventToChatMessage(event);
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
      break;
    case "DONE":
      next.phase = "done";
      next.status = event.status ?? null;
      if (typeof event.error === "number") next.error = event.error;
      // The terminal event carries the best-so-far code/render, which can differ
      // from the last iteration's; reflect it so the editor matches what is saved.
      if (p?.code) next.code = p.code;
      if (p?.render) next.currentRender = p.render;
      break;
  }

  return next;
}

export function useAgentRun(): UseAgentRun {
  const [state, setState] = useState<AgentRunState>(INITIAL_STATE);

  const stopRef = useRef<null | (() => void)>(null);
  const runIdRef = useRef<string | null>(null);
  // Revisions the user sent before the backend assigned a runId. Buffered here
  // and flushed once runId arrives, so an early revision isn't dropped forever.
  const pendingRevisionsRef = useRef<{ id: string; message: string }[]>([]);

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

  const start = useCallback((config: StartConfig) => {
    stopRef.current?.();
    runIdRef.current = null;
    pendingRevisionsRef.current = [];
    setState({
      ...INITIAL_STATE,
      phase: "running",
      model: config.model,
      mode: config.mode,
    });
    stopRef.current = startRealRun(config, (event) => {
      setState((prev) => applyEvent(prev, event));
      // The moment runId becomes known, flush any revisions buffered before it.
      if (event.runId && !runIdRef.current) {
        runIdRef.current = event.runId;
        const pending = pendingRevisionsRef.current;
        pendingRevisionsRef.current = [];
        for (const p of pending) postRevision(event.runId, p.message, p.id);
      }
    }, { onConnectionStatus });
  }, [postRevision, onConnectionStatus]);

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
      const wasActive = prev.phase === "running" || prev.phase === "paused";
      if (!wasActive) return prev;
      return { ...prev, phase: "done", status: "stopped" };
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

  // Clean up an in-flight stream if the component unmounts.
  useEffect(() => () => stopRef.current?.(), []);

  return { state, start, stop, pause, resume, patchState, sendRevision };
}
