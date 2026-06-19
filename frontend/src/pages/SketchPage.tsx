import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { Save } from "lucide-react";
import type { ModelId, RunMode } from "../types";
import { useAgentRun } from "../hooks/useAgentRun";
import { useMockAgentRun, isMockMode } from "../hooks/useMockAgentRun";
import { useAuth } from "../contexts/AuthContext";
import { BACKEND_URL } from "../lib/constants";
import PromptBar from "../components/PromptBar";
import StageTracker from "../components/StageTracker";
import TokenMeter from "../components/TokenMeter";
import IterationReadout from "../components/IterationReadout";
import RenderPanel from "../components/RenderPanel";
import CodePanel from "../components/CodePanel";
import ResultBar from "../components/ResultBar";
import IterationTimeline from "../components/IterationTimeline";
import ProgressBar from "../components/ProgressBar";
import ChatPanel from "../components/ChatPanel";
import ToastContainer, { type ToastData } from "../components/Toast";

export default function SketchPage() {
  const realRun = useAgentRun();
  const mockRun = useMockAgentRun();
  const { state, start, stop, pause, resume, patchState, sendRevision } = isMockMode() ? mockRun : realRun;
  const { user } = useAuth();

  const [prompt, setPrompt] = useState("a glowing sun over a calm sea");
  const [model, setModel] = useState<ModelId>(state.model);
  const [mode, setMode] = useState<RunMode>(state.mode);
  const [rendering, setRendering] = useState(false);
  const [uploadedTargetImage, setUploadedTargetImage] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const prevPhaseRef = useRef(state.phase);

  const addToast = useCallback((toast: Omit<ToastData, "id">) => {
    setToasts((prev) => [...prev, { ...toast, id: crypto.randomUUID() }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    if (prevPhaseRef.current !== "done" && state.phase === "done") {
      const converged = state.status === "converged";
      addToast({
        type: "info",
        message: "Generation complete",
        autoDismissMs: 5000,
      });
      addToast({
        type: converged ? "success" : "warning",
        message: converged
          ? "Converged within target error"
          : "Stopped at max loops \u2014 error still above threshold",
      });
    }
    if (prevPhaseRef.current === "done" && state.phase !== "done") {
      setToasts([]);
    }
    prevPhaseRef.current = state.phase;
  }, [state.phase, state.status, addToast]);

  const running = state.phase === "running";
  const active = running || state.phase === "paused";
  const canSendRevision = state.phase === "running" || state.phase === "paused";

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

  const handleIterationSelect = useCallback(
    (iteration: number | null) => {
      patchState({ selectedIteration: iteration });
    },
    [patchState]
  );

  // Derive displayed values: if a historical iteration is selected, show its data
  const viewed = useMemo(() => {
    if (state.selectedIteration == null) {
      return {
        iteration: state.iteration,
        error: state.error,
        render: state.currentRender,
        code: state.code,
      };
    }
    const snap = state.iterations.find(
      (s) => s.iteration === state.selectedIteration
    );
    if (!snap) {
      return {
        iteration: state.iteration,
        error: state.error,
        render: state.currentRender,
        code: state.code,
      };
    }
    return {
      iteration: snap.iteration,
      error: snap.error,
      render: snap.render,
      code: snap.code,
    };
  }, [state.selectedIteration, state.iterations, state.iteration, state.error, state.currentRender, state.code]);

  const isViewingHistory = state.selectedIteration != null;

  return (
    <div data-component="SketchPage" className="mx-auto flex h-full max-w-7xl flex-col gap-3 p-4">
      <PromptBar
        prompt={prompt}
        onPromptChange={setPrompt}
        model={model}
        onModelChange={setModel}
        mode={mode}
        onModeChange={setMode}
        phase={state.phase}
        onStart={() => {
          start({ prompt, model, mode, targetImageDataUrl: uploadedTargetImage });
          setUploadedTargetImage(null);
        }}
        onStop={stop}
        onPause={pause}
        onResume={resume}
      />

      <StageTracker currentStage={state.currentStage} phase={state.phase} />

      <ProgressBar
        currentStage={state.currentStage}
        iteration={state.iteration}
        maxLoops={state.maxLoops}
        phase={state.phase}
      />

      <div className="grid grid-cols-3 gap-3">
        <TokenMeter tokens={state.totalTokens} />
        <div className="col-span-2">
          <IterationReadout
            iteration={viewed.iteration}
            maxLoops={state.iterations.length > 0 ? state.iterations.length : state.maxLoops}
            error={viewed.error}
            errorThreshold={state.errorThreshold}
            status={isViewingHistory ? null : state.status}
            viewingHistory={isViewingHistory}
          />
        </div>
      </div>

      <ResultBar phase={state.phase} render={state.currentRender} code={state.code} />

      {state.phase === "done" && user && (
        <div className="flex items-center gap-2 rounded-lg border border-accent2/30 bg-accent2/5 px-4 py-2 text-sm text-accent2">
          <Save size={14} />
          <span>Sketch saved</span>
          <span className="text-slate-500">—</span>
          <Link
            to={`/dashboard/${user.username}`}
            className="underline underline-offset-2 hover:text-accent2/80"
          >
            View in Dashboard
          </Link>
        </div>
      )}

      {/* Chat (narrow) on left, Render + Code side-by-side (wider) on right */}
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(260px,1fr)_3fr] gap-3">
        <ChatPanel
          messages={state.chatMessages}
          onSendRevision={sendRevision}
          canSend={canSendRevision}
          isIdle={state.phase === "idle"}
          mode={mode}
          uploadedImage={uploadedTargetImage}
          onUploadedImageChange={setUploadedTargetImage}
        />
        <div className="grid min-h-0 grid-cols-2 gap-3">
          <RenderPanel render={viewed.render} code={viewed.code} iteration={viewed.iteration} rendering={rendering} />
          <CodePanel
            code={viewed.code}
            editable={state.phase === "done" && !isViewingHistory}
            onCodeEdit={handleCodeEdit}
          />
        </div>
      </div>

      {state.iterations.length > 0 && (
        <IterationTimeline
          iterations={state.iterations}
          selectedIteration={state.selectedIteration}
          currentIteration={state.iteration}
          onSelect={handleIterationSelect}
        />
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
