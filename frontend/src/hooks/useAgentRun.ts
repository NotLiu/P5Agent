// =============================================================================
// useAgentRun — client-side agent loop orchestrator.
//
// Drives the generate → render → evaluate → revise loop via individual
// REST calls instead of a single SSE stream. The public interface
// (UseAgentRun, StartConfig) is unchanged so consuming components need
// no modifications.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import {
  INITIAL_STATE,
  type AgentRunState,
  type ChatMessage,
  type EvaluateResponse,
  type GenerateResponse,
  type IterationSnapshot,
  type ModelId,
  type ReviseResponse,
  type RunMode,
  type StageEvent,
} from "../types";
import { captureCanvasWhenReady } from "../lib/canvasCapture";
import { BACKEND_URL } from "../lib/constants";

/** Handle exposed by the updated RenderPanel (built by another child session). */
export interface RenderPanelHandle {
  getIframe: () => HTMLIFrameElement | null;
}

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

function makeChatMessage(
  type: ChatMessage["type"],
  content: string,
  extra?: Partial<ChatMessage>,
): ChatMessage {
  return {
    id: nextChatId(),
    type,
    content,
    timestamp: Date.now(),
    ...extra,
  };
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

/** Build auth + JSON headers. */
function buildHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = localStorage.getItem("p5agent_token");
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

/** Typed fetch helper that throws on non-OK responses. */
async function apiFetch<T>(
  url: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
): Promise<T> {
  const resp = await fetch(url, {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify(body),
    signal,
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => resp.statusText);
    throw new Error(`${resp.status}: ${text}`);
  }
  return resp.json() as Promise<T>;
}

export function useAgentRun(
  captureRef?: RefObject<RenderPanelHandle | null>,
): UseAgentRun {
  const [state, setState] = useState<AgentRunState>(INITIAL_STATE);

  const stopRef = useRef<null | (() => void)>(null);
  const pauseRef = useRef(false);
  const pendingRevisionRef = useRef<string | null>(null);

  // ---- helpers that close over setState ----

  /** Append a synthetic StageEvent to the log + update state in one shot. */
  const emit = useCallback(
    (
      event: StageEvent,
      patch: Partial<AgentRunState>,
      chatMsg?: ChatMessage,
    ) => {
      setState((prev) => {
        const next: AgentRunState = {
          ...prev,
          ...patch,
          currentStage: event.stage,
          iteration: event.iteration,
          totalTokens: event.tokens,
          log: [...prev.log, event],
        };
        if (chatMsg) {
          next.chatMessages = [...prev.chatMessages, chatMsg];
        }
        return next;
      });
    },
    [],
  );

  // ---- main loop ----

  const start = useCallback(
    async (config: StartConfig) => {
      // Abort any in-flight run
      stopRef.current?.();
      pauseRef.current = false;
      pendingRevisionRef.current = null;

      const abortController = new AbortController();
      stopRef.current = () => abortController.abort();
      const signal = abortController.signal;

      setState({
        ...INITIAL_STATE,
        phase: "running",
        model: config.model,
        mode: config.mode,
      });

      let totalTokens = 0;
      let currentCode: string | null = null;
      let targetImage: string | null = null;
      let currentError = 1.0;
      let currentSimilarity: number | null = null;
      let lastRenderImage: string | null = null;
      const feedbackHistory: {
        iteration: number;
        error: number;
        feedback: string;
      }[] = [];
      const maxLoops = INITIAL_STATE.maxLoops;
      const errorThreshold = INITIAL_STATE.errorThreshold;

      try {
        // ── Step 1: Generate ──────────────────────────────────────────

        emit(
          {
            stage: "GENERATE_CODE",
            iteration: 0,
            tokens: totalTokens,
          },
          {},
          makeChatMessage("agent", "Generating initial code..."),
        );

        const genData = await apiFetch<GenerateResponse>(
          `${BACKEND_URL}/api/generate`,
          {
            prompt: config.prompt,
            model: config.model,
            mode: config.mode,
            target_image_data_url: config.targetImageDataUrl ?? undefined,
          },
          signal,
        );

        currentCode = genData.code;
        totalTokens += genData.tokens;
        targetImage = genData.target_image ?? null;

        // If a target image came back, emit a GENERATE_IMAGE event first
        if (targetImage) {
          emit(
            {
              stage: "GENERATE_IMAGE",
              iteration: 0,
              tokens: totalTokens,
              payload: { targetImage },
            },
            { targetImage },
            makeChatMessage("agent", "Target image generated.", {
              image: targetImage,
            }),
          );
        }

        // Emit GENERATE_CODE with the code
        emit(
          {
            stage: "GENERATE_CODE",
            iteration: 0,
            tokens: totalTokens,
            payload: { code: currentCode },
          },
          {
            code: currentCode,
            totalTokens,
          },
          makeChatMessage("agent", "Initial code drafted."),
        );

        // Also upsert iteration snapshot for iteration 0
        setState((prev) => ({
          ...prev,
          iterations: upsertSnapshot(prev.iterations, 0, {
            code: currentCode,
          }),
        }));

        // ── Step 2: Loop ──────────────────────────────────────────────

        for (let i = 1; i <= maxLoops; i++) {
          if (signal.aborted) break;

          // Check pause — spin-wait until unpaused or aborted
          while (pauseRef.current && !signal.aborted) {
            await new Promise((r) => setTimeout(r, 200));
          }
          if (signal.aborted) break;

          // ── 2a. Render (client-side) ──────────────────────────────

          // Push code into state so RenderPanel renders it in the iframe
          setState((prev) => ({ ...prev, code: currentCode }));

          // Give the iframe time to load and render the sketch
          await new Promise((r) => setTimeout(r, 800));

          const iframe = captureRef?.current?.getIframe() ?? null;
          let renderImage: string | null = null;
          if (iframe) {
            renderImage = await captureCanvasWhenReady(iframe);
          }

          lastRenderImage = renderImage;

          emit(
            {
              stage: "RENDER",
              iteration: i,
              tokens: totalTokens,
              payload: { render: renderImage ?? undefined },
            },
            {
              currentRender: renderImage,
            },
            makeChatMessage("agent", `Rendering iteration ${i}...`, {
              iteration: i,
              image: renderImage ?? undefined,
            }),
          );

          // Upsert render snapshot
          setState((prev) => ({
            ...prev,
            iterations: upsertSnapshot(prev.iterations, i, {
              render: renderImage,
              code: currentCode,
            }),
          }));

          if (!renderImage) {
            emit(
              {
                stage: "DONE",
                iteration: i,
                tokens: totalTokens,
                status: "max_loops",
                payload: { message: "Failed to capture canvas" },
              },
              { phase: "done", status: "max_loops" },
              makeChatMessage("error", "Failed to capture canvas."),
            );
            return;
          }

          // ── 2b. Evaluate ──────────────────────────────────────────

          const evalData = await apiFetch<EvaluateResponse>(
            `${BACKEND_URL}/api/evaluate`,
            {
              prompt: config.prompt,
              render_image: renderImage,
              target_image: targetImage ?? undefined,
            },
            signal,
          );

          totalTokens += evalData.tokens;
          currentError = evalData.error;
          currentSimilarity = evalData.similarity;

          feedbackHistory.push({
            iteration: i,
            error: evalData.error,
            feedback: evalData.feedback,
          });

          const errorPct = `${(evalData.error * 100).toFixed(1)}%`;
          const feedbackSnippet = evalData.feedback
            ? `\n${evalData.feedback}`
            : "";

          emit(
            {
              stage: "COMPARE",
              iteration: i,
              tokens: totalTokens,
              error: evalData.error,
              similarity: evalData.similarity,
              payload: { message: evalData.feedback },
            },
            {
              error: evalData.error,
              similarity: evalData.similarity,
              totalTokens,
            },
            makeChatMessage(
              "agent",
              `Evaluating... Error: ${errorPct}${feedbackSnippet}`,
              { iteration: i },
            ),
          );

          // Upsert error into snapshot
          setState((prev) => ({
            ...prev,
            iterations: upsertSnapshot(prev.iterations, i, {
              error: evalData.error,
            }),
          }));

          // ── 2c. Check convergence ─────────────────────────────────

          if (currentError <= errorThreshold) break;
          if (i === maxLoops) break;

          // ── 2d. Revise ────────────────────────────────────────────

          // Check pause again before revising
          while (pauseRef.current && !signal.aborted) {
            await new Promise((r) => setTimeout(r, 200));
          }
          if (signal.aborted) break;

          // Grab any pending user revision message
          const userMsg = pendingRevisionRef.current;
          pendingRevisionRef.current = null;

          emit(
            {
              stage: "REVISE",
              iteration: i,
              tokens: totalTokens,
            },
            {},
            makeChatMessage("agent", "Revising code based on feedback...", {
              iteration: i,
            }),
          );

          const revData: ReviseResponse = await apiFetch<ReviseResponse>(
            `${BACKEND_URL}/api/revise`,
            {
              prompt: config.prompt,
              code: currentCode,
              feedback: evalData.feedback,
              model: config.model,
              feedback_history: feedbackHistory,
              user_message: userMsg ?? undefined,
              has_target_image: !!targetImage,
            },
            signal,
          );

          currentCode = revData.code;
          totalTokens += revData.tokens;

          emit(
            {
              stage: "REVISE",
              iteration: i,
              tokens: totalTokens,
              payload: { code: currentCode ?? undefined },
            },
            {
              code: currentCode,
              totalTokens,
            },
          );

          // Upsert revised code into snapshot
          setState((prev) => ({
            ...prev,
            iterations: upsertSnapshot(prev.iterations, i, {
              code: currentCode,
            }),
          }));
        }

        // ── Step 3: DONE ────────────────────────────────────────────

        if (signal.aborted) return;

        const status = currentError <= errorThreshold ? "converged" : "max_loops";

        emit(
          {
            stage: "DONE",
            iteration: feedbackHistory.length,
            tokens: totalTokens,
            status,
            error: currentError,
          },
          {
            phase: "done",
            status,
            error: currentError,
            similarity: currentSimilarity,
            totalTokens,
          },
          makeChatMessage(
            "system",
            `Done! Status: ${status}`,
          ),
        );

        // ── Step 4: Save sketch (best-effort) ───────────────────────

        const token = localStorage.getItem("p5agent_token");
        if (token && currentCode) {
          fetch(`${BACKEND_URL}/api/sketches`, {
            method: "POST",
            headers: buildHeaders(),
            body: JSON.stringify({
              prompt: config.prompt,
              mode: config.mode,
              model: config.model,
              token_usage: totalTokens,
              status,
              error: currentError,
              p5_code: currentCode,
              target_image_url: targetImage ?? undefined,
              render_image_url: lastRenderImage ?? undefined,
              iterations: feedbackHistory.map((fh) => ({
                iteration: fh.iteration,
                error: fh.error,
                feedback: fh.feedback,
              })),
              event_log: [],
            }),
          }).catch(() => {});
        }
      } catch (err) {
        if ((err as Error).name === "AbortError") return;

        const errorMessage =
          err instanceof Error ? err.message : "Unknown error";

        emit(
          {
            stage: "DONE",
            iteration: feedbackHistory.length,
            tokens: totalTokens,
            status: "max_loops",
            payload: { message: errorMessage },
          },
          {
            phase: "done",
            status: "max_loops",
            totalTokens,
          },
          makeChatMessage("error", `Error: ${errorMessage}`),
        );
      }
    },
    [captureRef, emit],
  );

  const stop = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    pauseRef.current = false;
    setState((prev) => ({
      ...prev,
      phase:
        prev.phase === "running" || prev.phase === "paused"
          ? "idle"
          : prev.phase,
    }));
  }, []);

  const pause = useCallback(() => {
    pauseRef.current = true;
    setState((prev) => {
      if (prev.phase !== "running") return prev;
      const event: StageEvent = {
        stage: "PAUSED",
        iteration: prev.iteration,
        tokens: prev.totalTokens,
      };
      return {
        ...prev,
        phase: "paused",
        currentStage: "PAUSED",
        log: [...prev.log, event],
        chatMessages: [
          ...prev.chatMessages,
          makeChatMessage("system", "Run paused — waiting for your revision..."),
        ],
      };
    });
  }, []);

  const resume = useCallback(() => {
    pauseRef.current = false;
    setState((prev) => {
      if (prev.phase !== "paused") return prev;
      const event: StageEvent = {
        stage: "RESUMED",
        iteration: prev.iteration,
        tokens: prev.totalTokens,
      };
      return {
        ...prev,
        phase: "running",
        currentStage: "RESUMED",
        log: [...prev.log, event],
        chatMessages: [
          ...prev.chatMessages,
          makeChatMessage("system", "Run resumed with your revision."),
        ],
      };
    });
  }, []);

  const patchState = useCallback((patch: Partial<AgentRunState>) => {
    setState((prev) => ({ ...prev, ...patch }));
  }, []);

  const sendRevision = useCallback((message: string) => {
    pendingRevisionRef.current = message;

    const userMsg = makeChatMessage("user", message, { queued: true });
    setState((prev) => ({
      ...prev,
      chatMessages: [...prev.chatMessages, userMsg],
    }));
  }, []);

  // Clean up an in-flight run if the component unmounts.
  useEffect(() => () => stopRef.current?.(), []);

  return { state, start, stop, pause, resume, patchState, sendRevision };
}
