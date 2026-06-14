# P5Agent — Frontend (Phase 1)

The agent harness web app. Phase 1 stands up the **UI shell + observability surface**
and a **fake event source**, leaving the **agent state machine** for you to implement by hand.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:5173.

## What's provided

- **Full visual UI** — `src/components/*` (prompt bar, model routing menu, stage tracker,
  token meter, iteration/error readout, target image / render / code panels, result + download).
- **Shared contract** — `src/types.ts` (`Stage`, `StageEvent`, `AgentRunState`).
- **Fake event source** — `src/lib/fakeEventSource.ts` simulates the backend's `StageEvent`
  stream so you can build without any models or API keys.

## Your task (the learning surface)

Implement the state machine in:

> `src/hooks/useAgentRun.ts`

It currently returns `INITIAL_STATE` and a no-op `start`, so the UI renders an **idle**
dashboard. Make it:

1. Call `startFakeRun(config, onEvent)` when `start()` is invoked.
2. Reduce each incoming `StageEvent` into `AgentRunState` (see the per-stage guidance in the
   file's comments).
3. Update the running token total, current stage, iteration, error/similarity, and artifacts.
4. Handle `stop()` + cleanup.

When done, clicking **Run** should animate the stage tracker, tick the token meter, update
the error readout each loop, swap in renders/code, and end with a downloadable result.

## Phase 2 (later)

Replace `fakeEventSource` with a real SSE stream from the backend (`POST /api/run`). The
`StageEvent` contract stays identical, so your Phase 1 state machine keeps working.
