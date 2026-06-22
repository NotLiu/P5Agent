// =============================================================================
// REAL EVENT SOURCE  (Phase 2)
//
// POSTs the run config to the backend and parses the Server-Sent Events stream,
// calling `onEvent` for each StageEvent. Same contract as the fake source, so
// the state machine in useAgentRun is unchanged.
//
//   const stop = startRealRun({ prompt, model, mode }, onEvent);
//   stop();  // aborts the request / stream
//
// Resilience (F4):
//   * Idle timeout — if no bytes arrive for IDLE_TIMEOUT_MS (no event AND no
//     heartbeat comment frame), the current attempt is considered dead. The
//     backend emits heartbeats well within this window, so this only trips on a
//     genuinely stalled/hung stream rather than a slow-but-alive one.
//   * Bounded reconnect — on an unexpected drop before the terminal DONE event,
//     re-attach to the SAME run via GET /api/run/{id}/stream with a
//     `Last-Event-ID` so the server replays missed events and the live stream
//     continues. Capped at MAX_RECONNECT_ATTEMPTS with exponential backoff;
//     when exhausted (or unrecoverable) a terminal `disconnected` DONE event is
//     surfaced so the UI never hangs in 'running'.
// =============================================================================

import type { ModelId, RunMode, StageEvent } from "../types";
import { BACKEND_URL } from "./constants";

export interface RealRunConfig {
  prompt: string;
  model: ModelId;
  mode: RunMode;
  targetImageDataUrl?: string | null;
  /** Continuation: the finished sketch's code to continue from. */
  seedCode?: string | null;
  /** Continuation: the original sketch description, judged against by the evaluator. */
  basePrompt?: string | null;
}

/** Connection-lifecycle signal for the UI (not part of the StageEvent contract). */
export type RunConnectionStatus =
  | { kind: "reconnecting"; attempt: number; max: number }
  | { kind: "reconnected" };

export interface RealRunHooks {
  onConnectionStatus?: (status: RunConnectionStatus) => void;
}

function numberEnv(key: string, fallback: number): number {
  const raw = (import.meta.env as Record<string, string | undefined>)[key];
  const n = raw === undefined ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// Tunable via Vite env (mirrors the backend's SSE_* knobs). Must stay above the
// backend heartbeat interval (default 15s) so a healthy-but-quiet stream isn't
// mistaken for dead.
/** No bytes (event or heartbeat) for this long => the attempt is dead. */
const IDLE_TIMEOUT_MS = numberEnv("VITE_SSE_IDLE_TIMEOUT_MS", 40_000);
/** Total reconnect attempts across a run before giving up. */
const MAX_RECONNECT_ATTEMPTS = numberEnv("VITE_SSE_MAX_RECONNECTS", 5);
const RECONNECT_BASE_DELAY_MS = numberEnv("VITE_SSE_RECONNECT_BASE_MS", 1_000);
const RECONNECT_MAX_DELAY_MS = numberEnv("VITE_SSE_RECONNECT_MAX_MS", 8_000);

class IdleTimeoutError extends Error {
  constructor() {
    super("SSE idle timeout");
    this.name = "IdleTimeoutError";
  }
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

/** reader.read() that rejects with IdleTimeoutError if nothing arrives in `ms`. */
function readWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  ms: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new IdleTimeoutError()), ms);
    reader.read().then(
      (r) => {
        clearTimeout(timer);
        resolve(r);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export function startRealRun(
  config: RealRunConfig,
  onEvent: (event: StageEvent) => void,
  hooks?: RealRunHooks,
): () => void {
  let stopped = false;
  let controller = new AbortController();
  let runId: string | undefined;
  let lastEventId = 0;
  let sawTerminal = false;

  const emitDisconnected = (message: string) => {
    onEvent({
      stage: "DONE",
      iteration: 0,
      tokens: 0,
      status: "disconnected",
      payload: { message },
    });
  };

  // Consume one response body to completion (or until it errors / idle-times-out),
  // parsing SSE frames and tracking the last event id seen.
  const consumeResponse = async (resp: Response): Promise<void> => {
    const reader = resp.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    for (;;) {
      const { done, value } = await readWithIdleTimeout(reader, IDLE_TIMEOUT_MS);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // SSE frames are separated by a blank line ("\n\n").
      let sep: number;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);

        const lines = frame.split("\n");
        for (const line of lines) {
          if (line.startsWith("id:")) {
            const n = parseInt(line.slice(3).trim(), 10);
            if (!Number.isNaN(n)) lastEventId = n;
          }
        }

        const data = lines
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .join("\n");

        if (!data) continue; // comment / heartbeat frame
        try {
          const parsed = JSON.parse(data) as StageEvent;
          // Capture the run id from events too: the X-Run-Id header isn't always
          // readable cross-origin, and we need the id to re-attach on reconnect.
          if (!runId && parsed.runId) runId = parsed.runId;
          if (runId && !parsed.runId) parsed.runId = runId;
          if (parsed.stage === "DONE") sawTerminal = true;
          onEvent(parsed);
        } catch {
          // ignore malformed frames
        }
      }
    }
  };

  const run = async () => {
    let reconnects = 0;

    for (;;) {
      if (stopped) return;
      controller = new AbortController();
      const isInitial = runId === undefined;

      try {
        const headers: Record<string, string> = {};
        const token = localStorage.getItem("p5agent_token");
        if (token) headers["Authorization"] = `Bearer ${token}`;

        let resp: Response;
        if (isInitial) {
          headers["Content-Type"] = "application/json";
          const { targetImageDataUrl, seedCode, basePrompt, ...rest } = config;
          const body: Record<string, unknown> = { ...rest };
          if (targetImageDataUrl) body.target_image_data_url = targetImageDataUrl;
          if (seedCode) body.seed_code = seedCode;
          if (basePrompt) body.base_prompt = basePrompt;
          resp = await fetch(`${BACKEND_URL}/api/run`, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
            signal: controller.signal,
          });
        } else {
          headers["Last-Event-ID"] = String(lastEventId);
          resp = await fetch(
            `${BACKEND_URL}/api/run/${runId}/stream?last_event_id=${lastEventId}`,
            { method: "GET", headers, signal: controller.signal },
          );
          if (resp.status === 404) {
            // The run's stream is gone (finished + expired) — can't resume.
            emitDisconnected(
              "Connection lost and the run could no longer be resumed — it may have finished on the server. Check your dashboard.",
            );
            return;
          }
        }

        if (!resp.ok || !resp.body) {
          throw new Error(`Backend responded ${resp.status} ${resp.statusText}`);
        }

        if (isInitial) runId = resp.headers.get("X-Run-Id") ?? undefined;
        else hooks?.onConnectionStatus?.({ kind: "reconnected" });

        await consumeResponse(resp);

        // Reader hit `done`. If we saw the terminal DONE (or were stopped), the
        // run is complete. Otherwise the stream ended early — treat as a drop.
        if (stopped || sawTerminal) return;
      } catch (err) {
        if (stopped) return;
        if (sawTerminal) return;
        if ((err as { name?: string })?.name === "AbortError") {
          // Aborted but not by stop() and not terminal — fall through to reconnect.
        }
      }

      // Reached here => unexpected drop / idle timeout before terminal DONE.
      controller.abort();
      if (stopped || sawTerminal) return;

      if (runId === undefined) {
        // Never established the initial connection: nothing to re-attach to.
        emitDisconnected(
          "Connection error: couldn't reach the server to start the run.",
        );
        return;
      }

      reconnects += 1;
      if (reconnects > MAX_RECONNECT_ATTEMPTS) {
        emitDisconnected(
          `Connection lost — couldn't reconnect after ${MAX_RECONNECT_ATTEMPTS} attempts. The run may still be completing on the server; check your dashboard.`,
        );
        return;
      }

      hooks?.onConnectionStatus?.({
        kind: "reconnecting",
        attempt: reconnects,
        max: MAX_RECONNECT_ATTEMPTS,
      });

      const backoff = Math.min(
        RECONNECT_BASE_DELAY_MS * 2 ** (reconnects - 1),
        RECONNECT_MAX_DELAY_MS,
      );
      await delay(backoff, controller.signal);
    }
  };

  run();

  return () => {
    stopped = true;
    controller.abort();
  };
}
