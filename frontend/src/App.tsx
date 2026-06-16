import { useState, useCallback } from "react";
import { Brush } from "lucide-react";
import type { ModelId, RunMode } from "./types";
import { useAgentRun } from "./hooks/useAgentRun";
import PromptBar from "./components/PromptBar";
import StageTracker from "./components/StageTracker";
import TokenMeter from "./components/TokenMeter";
import IterationReadout from "./components/IterationReadout";
import TargetImagePanel from "./components/TargetImagePanel";
import RenderPanel from "./components/RenderPanel";
import CodePanel from "./components/CodePanel";
import ResultBar from "./components/ResultBar";

const BACKEND_URL =
  (import.meta.env.VITE_BACKEND_URL as string | undefined) ?? "http://localhost:8000";

export default function App() {
  const { state, start, stop, patchState } = useAgentRun();

  const [prompt, setPrompt] = useState("a glowing sun over a calm sea");
  const [model, setModel] = useState<ModelId>(state.model);
  const [mode, setMode] = useState<RunMode>(state.mode);
  const [rendering, setRendering] = useState(false);

  const running = state.phase === "running";

  const handleCodeEdit = useCallback(
    async (code: string) => {
      patchState({ code });
      setRendering(true);
      try {
        const resp = await fetch(`${BACKEND_URL}/api/render`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
        });
        if (!resp.ok) return;
        const data = await resp.json();
        if (data.image) {
          patchState({ currentRender: data.image });
        }
      } finally {
        setRendering(false);
      }
    },
    [patchState]
  );

  return (
    <div className="mx-auto flex h-screen max-w-7xl flex-col gap-3 p-4">
      <header className="flex items-center gap-2">
        <Brush size={20} className="text-accent" />
        <h1 className="text-lg font-semibold text-slate-100">P5Agent</h1>
        <span className="text-sm text-slate-500">creative-coding agent harness</span>
      </header>

      <PromptBar
        prompt={prompt}
        onPromptChange={setPrompt}
        model={model}
        onModelChange={setModel}
        mode={mode}
        onModeChange={setMode}
        running={running}
        onStart={() => start({ prompt, model, mode })}
        onStop={stop}
      />

      <StageTracker currentStage={state.currentStage} phase={state.phase} />

      <div className="grid grid-cols-3 gap-3">
        <TokenMeter tokens={state.totalTokens} />
        <div className="col-span-2">
          <IterationReadout
            iteration={state.iteration}
            maxLoops={state.maxLoops}
            error={state.error}
            errorThreshold={state.errorThreshold}
          />
        </div>
      </div>

      <ResultBar status={state.status} phase={state.phase} render={state.currentRender} code={state.code} />

      <div className="grid min-h-0 flex-1 grid-cols-3 gap-3">
        <TargetImagePanel targetImage={state.targetImage} mode={state.mode} />
        <RenderPanel render={state.currentRender} iteration={state.iteration} rendering={rendering} />
        <CodePanel
          code={state.code}
          editable={state.phase === "done"}
          onCodeEdit={handleCodeEdit}
        />
      </div>
    </div>
  );
}
