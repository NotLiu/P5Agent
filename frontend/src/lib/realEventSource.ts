// =============================================================================
// REAL EVENT SOURCE  (Phase 2)
//
// Drop-in replacement for startFakeRun: it POSTs the run config to the backend
// and parses the Server-Sent Events stream, calling `onEvent` for each StageEvent.
// Same contract as the fake source, so the state machine in useAgentRun is
// unchanged.
//
//   const stop = startRealRun({ prompt, model, mode }, onEvent);
//   stop();  // aborts the request / stream
// =============================================================================

import type { ModelId, RunMode, StageEvent } from "../types";
import { BACKEND_URL } from "./constants";

export interface RealRunConfig {
  prompt: string;
  model: ModelId;
  mode: RunMode;
  targetImageDataUrl?: string | null;
}

export function startRealRun(
  config: RealRunConfig,
  onEvent: (event: StageEvent) => void
): () => void {
  const controller = new AbortController();

  (async () => {
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const token = localStorage.getItem("p5agent_token");
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }

      const { targetImageDataUrl, ...rest } = config;
      const body: Record<string, unknown> = { ...rest };
      if (targetImageDataUrl) {
        body.target_image_data_url = targetImageDataUrl;
      }

      const resp = await fetch(`${BACKEND_URL}/api/run`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`Backend responded ${resp.status} ${resp.statusText}`);
      }

      // Parse run ID from response header — injected into each parsed event
      const runId = resp.headers.get("X-Run-Id") ?? undefined;

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      // SSE frames are separated by a blank line ("\n\n").
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sep: number;
        while ((sep = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);

          const data = frame
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .join("\n");

          if (!data) continue; // comment/keep-alive frame
          try {
            const parsed = JSON.parse(data) as StageEvent;
            // Carry runId through if we got it from the header
            if (runId && !parsed.runId) {
              parsed.runId = runId;
            }
            onEvent(parsed);
          } catch {
            // ignore malformed frames
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      // Surface connection/setup errors as a terminal event so the UI doesn't hang.
      onEvent({
        stage: "DONE",
        iteration: 0,
        tokens: 0,
        status: "max_loops",
        payload: { message: `Connection error: ${(err as Error).message}` },
      });
    }
  })();

  return () => controller.abort();
}
