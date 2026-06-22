import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { Save } from "lucide-react";
import type { ChatMessage, ModelId, RunMode } from "../types";
import { useAgentRun } from "../hooks/useAgentRun";
import { useMockAgentRun, isMockMode } from "../hooks/useMockAgentRun";
import { useAuth } from "../contexts/AuthContext";
import { BACKEND_URL } from "../lib/constants";
import { authHeaders } from "../lib/api";
import StageTracker from "../components/StageTracker";
import TokenMeter from "../components/TokenMeter";
import IterationReadout from "../components/IterationReadout";
import RenderPanel from "../components/RenderPanel";
import CodePanel from "../components/CodePanel";
import IterationTimeline from "../components/IterationTimeline";
import ProgressBar from "../components/ProgressBar";
import ChatPanel from "../components/ChatPanel";
import ToastContainer, { type ToastData } from "../components/Toast";

export default function SketchPage() {
  const realRun = useAgentRun();
  const mockRun = useMockAgentRun();
  const { state, start, continueRun, reset, stop, pause, resume, patchState, sendRevision } = isMockMode() ? mockRun : realRun;
  const { user } = useAuth();

  const [model, setModel] = useState<ModelId>(state.model);
  const [mode, setMode] = useState<RunMode>(state.mode);
  const [rendering, setRendering] = useState(false);
  const [uploadedTargetImage, setUploadedTargetImage] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const prevPhaseRef = useRef(state.phase);
  const imageGroundedWarnedRef = useRef(false);

  const addToast = useCallback((toast: Omit<ToastData, "id">) => {
    setToasts((prev) => [...prev, { ...toast, id: crypto.randomUUID() }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Warn once per run when image_grounded mode produced no target image
  // (e.g. the image model isn't installed in the deploy) and the agent is
  // therefore proceeding prompt-only.
  useEffect(() => {
    if (imageGroundedWarnedRef.current || state.mode !== "image_grounded") return;
    const genImage = state.log.find((e) => e.stage === "GENERATE_IMAGE");
    if (genImage && !genImage.payload?.targetImage) {
      imageGroundedWarnedRef.current = true;
      addToast({
        type: "warning",
        message:
          "Couldn't generate a target image for image-grounded mode — proceeding prompt-only.",
      });
    }
  }, [state.log, state.mode, addToast]);

  useEffect(() => {
    if (prevPhaseRef.current !== "running" && state.phase === "running") {
      imageGroundedWarnedRef.current = false;
    }
    if (prevPhaseRef.current !== "done" && state.phase === "done") {
      if (state.status === "stopped") {
        addToast({
          type: "warning",
          message: "Run stopped — partial sketch saved.",
        });
      } else if (state.status === "disconnected") {
        addToast({
          type: "warning",
          message:
            "Connection lost — couldn't reconnect. The run may still be completing on the server; check your dashboard.",
        });
      } else {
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
            : `Stopped at max loops — final error: ${state.error != null ? `${(state.error * 100).toFixed(1)}%` : "unknown"}`,
        });
      }
    }
    if (prevPhaseRef.current === "done" && state.phase !== "done") {
      setToasts([]);
    }
    prevPhaseRef.current = state.phase;
  }, [state.phase, state.status, state.error, addToast]);

  const canSendRevision = state.phase === "running" || state.phase === "paused";

  // The agent is producing the next render: the codegen / render / revise
  // stages, plus the initial generating window before the first stage event
  // arrives (currentStage null / GENERATE_IMAGE) when there's nothing on the
  // canvas yet.
  const agentWorking =
    state.phase === "running" &&
    (state.currentStage === null ||
      state.currentStage === "GENERATE_IMAGE" ||
      state.currentStage === "GENERATE_CODE" ||
      state.currentStage === "RENDER" ||
      state.currentStage === "REVISE");

  const handleCodeEdit = useCallback(
    async (code: string) => {
      patchState({ code });
      setRendering(true);
      try {
        const resp = await fetch(`${BACKEND_URL}/api/render`, {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ code }),
        });
        if (!resp.ok) {
          addToast({ type: "warning", message: `Render failed (server error ${resp.status}).` });
          return;
        }
        const data = await resp.json();
        if (data.image) {
          patchState({ currentRender: data.image });
        }
        if (Array.isArray(data.errors) && data.errors.length > 0) {
          addToast({ type: "warning", message: `Sketch runtime error: ${data.errors.join("; ")}` });
        } else if (!data.image) {
          addToast({ type: "warning", message: "Render produced no image — check your code for errors." });
        }
      } catch {
        addToast({ type: "warning", message: "Render request failed — is the backend reachable?" });
      } finally {
        setRendering(false);
      }
    },
    [patchState, addToast]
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

  // Resolve a chat message's image reference to the data URL already held in
  // state (the iteration's render or the run's target image), so chat messages
  // don't each carry their own ~1MB copy.
  const resolveChatImage = useCallback(
    (msg: ChatMessage): string | null | undefined => {
      const ref = msg.imageRef;
      if (!ref) return undefined;
      if (ref.kind === "target") return state.targetImage;
      return state.iterations.find((s) => s.iteration === ref.iteration)?.render;
    },
    [state.targetImage, state.iterations]
  );

  return (
    <div data-component="SketchPage" className="mx-auto flex h-full max-w-7xl flex-col gap-3 p-4">
      <StageTracker currentStage={state.currentStage} phase={state.phase} queuePosition={state.queuePosition} queueTotal={state.queueTotal} />

      <ProgressBar
        currentStage={state.currentStage}
        iteration={state.iteration}
        maxLoops={state.maxLoops}
        phase={state.phase}
        status={state.status}
        render={state.currentRender}
        code={state.code}
        iterations={state.iterations}
        queuePosition={state.queuePosition}
        queueTotal={state.queueTotal}
        onStop={stop}
        onPause={pause}
        onResume={resume}
      />

      <div className="grid grid-cols-[minmax(300px,1.2fr)_3fr] gap-3">
        <TokenMeter tokens={state.totalTokens} />
        <IterationReadout
          iteration={viewed.iteration}
          maxLoops={state.maxLoops}
          error={viewed.error}
          errorThreshold={state.errorThreshold}
          status={isViewingHistory ? null : state.status}
          viewingHistory={isViewingHistory}
          isFinal={
            state.phase === "done" &&
            !isViewingHistory &&
            state.bestIteration != null
          }
        />
      </div>

      {state.phase === "done" && state.status !== "disconnected" && user && (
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
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(300px,1.2fr)_3fr] gap-3">
        <ChatPanel
          messages={state.chatMessages}
          resolveImage={resolveChatImage}
          onSendRevision={sendRevision}
          canSend={canSendRevision}
          busy={agentWorking}
          isIdle={state.phase === "idle"}
          mode={mode}
          uploadedImage={uploadedTargetImage}
          onUploadedImageChange={setUploadedTargetImage}
          model={model}
          onModelChange={setModel}
          onModeChange={setMode}
          phase={state.phase}
          currentStage={state.currentStage}
          iteration={state.iteration}
          onStart={(opts) => {
            start({ ...opts, targetImageDataUrl: opts.targetImageDataUrl ?? uploadedTargetImage });
            setUploadedTargetImage(null);
          }}
          onContinue={(opts) => continueRun(opts)}
          onNewSketch={() => {
            reset();
            setUploadedTargetImage(null);
          }}
        />
        <div className="grid min-h-0 grid-cols-2 gap-3">
          <RenderPanel render={viewed.render} code={viewed.code} iteration={viewed.iteration} rendering={rendering} agentWorking={agentWorking && !isViewingHistory} />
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
          bestIteration={state.bestIteration}
        />
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
