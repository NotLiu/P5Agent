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

export interface RealRunConfig {
  prompt: string;
  model: ModelId;
  mode: RunMode;
}

// Override via a .env file (VITE_BACKEND_URL=...) if the backend isn't on :8000.
const BACKEND_URL =
  (import.meta.env.VITE_BACKEND_URL as string | undefined) ?? "http://localhost:8000";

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

      const resp = await fetch(`${BACKEND_URL}/api/run`, {
        method: "POST",
        headers,
        body: JSON.stringify(config),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`Backend responded ${resp.status} ${resp.statusText}`);
      }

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
            onEvent(JSON.parse(data) as StageEvent);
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
