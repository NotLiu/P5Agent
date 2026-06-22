import { useEffect, useRef, useState } from "react";
import { MessageSquare, Send, Play, HelpCircle, Loader2, Plus } from "lucide-react";
import Panel from "./Panel";
import ChatMessageComponent from "./ChatMessage";
import ImageUpload from "./ImageUpload";
import ModelMenu from "./ModelMenu";
import type { ChatMessage, ModelId, RunMode, Stage } from "../types";

/* Short, live label for the persistent running indicator, derived from the
   current pipeline stage and loop iteration. */
function runningLabel(stage: Stage | null | undefined, iteration: number | undefined): string {
  switch (stage) {
    case "GENERATE_IMAGE":
      return "Generating image…";
    case "GENERATE_CODE":
      return "Drafting sketch…";
    case "RENDER":
      return iteration && iteration > 0 ? `Rendering iteration ${iteration}…` : "Rendering…";
    case "COMPARE":
      return "Evaluating…";
    case "REVISE":
      return "Revising…";
    default:
      return "Thinking…";
  }
}

/* ── Inline ModeToggle (same implementation as PromptBar) ────────── */
function ModeToggle({
  mode,
  onChange,
  disabled,
}: {
  mode: RunMode;
  onChange: (m: RunMode) => void;
  disabled: boolean;
}) {
  const opts: { id: RunMode; label: string }[] = [
    { id: "image_grounded", label: "Image" },
    { id: "prompt_only", label: "Prompt" },
  ];
  return (
    <div className="flex h-9 min-w-0 flex-1 rounded-lg border border-edge bg-ink p-0.5 text-sm">
      {opts.map((o) => (
        <button
          key={o.id}
          disabled={disabled}
          onClick={() => onChange(o.id)}
          className={`flex-1 rounded-md px-3 font-medium transition disabled:opacity-50 ${
            mode === o.id ? "bg-panel2 text-accent2" : "text-slate-400 hover:text-slate-200"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ── Props ───────────────────────────────────────────────────────── */
interface ChatPanelProps {
  messages: ChatMessage[];
  /** Resolves a message's imageRef to a data URL stored elsewhere in state. */
  resolveImage?: (message: ChatMessage) => string | null | undefined;
  onSendRevision: (message: string) => void;
  canSend: boolean;
  /** True while the agent is actively generating (GENERATE_IMAGE / GENERATE_CODE / RENDER / REVISE). */
  busy?: boolean;
  isIdle?: boolean;
  mode?: RunMode;
  uploadedImage?: string | null;
  onUploadedImageChange?: (dataUrl: string | null) => void;
  model?: ModelId;
  onModelChange?: (m: ModelId) => void;
  onModeChange?: (m: RunMode) => void;
  phase?: "idle" | "running" | "paused" | "done" | "queued";
  currentStage?: Stage | null;
  iteration?: number;
  onStart?: (opts: { prompt: string; model: ModelId; mode: RunMode; targetImageDataUrl?: string | null }) => void;
  /** Continue the finished sketch with a new prompt (keeps chat + history). */
  onContinue?: (opts: { prompt: string; model: ModelId; mode: RunMode }) => void;
  /** Clear everything and start a brand-new sketch. */
  onNewSketch?: () => void;
}

/* ── Component ───────────────────────────────────────────────────── */
export default function ChatPanel({
  messages,
  resolveImage,
  onSendRevision,
  canSend,
  busy,
  isIdle,
  mode,
  uploadedImage,
  onUploadedImageChange,
  model,
  onModelChange,
  onModeChange,
  phase,
  currentStage,
  iteration,
  onStart,
  onContinue,
  onNewSketch,
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [showTip, setShowTip] = useState(false);

  // Track the last sent prompt so we can restore it on error
  const pendingPromptRef = useRef<string | null>(null);

  // Auto-scroll to newest message
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  // Auto-focus on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Restore input when the operation errors out
  useEffect(() => {
    if (!pendingPromptRef.current) return;
    if (messages.length === 0) return;
    const lastMsg = messages[messages.length - 1];
    if (lastMsg.type === "error") {
      setInput(pendingPromptRef.current);
      pendingPromptRef.current = null;
    } else if (lastMsg.type !== "user") {
      pendingPromptRef.current = null;
    }
  }, [messages]);

  /* Derive effective phase: fall back to legacy isIdle / canSend signals */
  const effectivePhase: "idle" | "running" | "paused" | "done" | "queued" =
    phase ?? (isIdle ? "idle" : canSend ? "running" : "idle");

  const isIdleOrDone = effectivePhase === "idle" || effectivePhase === "done";

  /* Persistent live label while the run is active. */
  const progressLabel = runningLabel(currentStage, iteration);

  // Keep the running indicator in view as its stage/iteration changes
  useEffect(() => {
    if (effectivePhase === "running") {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [progressLabel, effectivePhase]);

  /* Determine if the input should be enabled */
  const inputEnabled = busy ? false : isIdleOrDone || canSend;

  /* Dynamic placeholder */
  const placeholder = (() => {
    if (busy) return "Agent is working\u2026";
    if (effectivePhase === "done") return "Continue this sketch...";
    if (effectivePhase === "queued") return "Waiting for a slot...";
    if (effectivePhase === "running" || effectivePhase === "paused") return "Send a revision...";
    // idle
    if (uploadedImage) return "Describe the target image...";
    return "Describe your sketch...";
  })();

  /* Handle image upload — auto-switch to image_grounded mode */
  const handleImageChange = (dataUrl: string | null) => {
    onUploadedImageChange?.(dataUrl);
    if (dataUrl && onModeChange && mode !== "image_grounded") {
      onModeChange("image_grounded");
    }
  };

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed) return;

    pendingPromptRef.current = trimmed;

    if (effectivePhase === "done" && onContinue && model && mode) {
      // Done-state send ALWAYS continues the same sketch (seeded continuation),
      // preserving the chat thread + iteration history.
      onContinue({ prompt: trimmed, model, mode });
      setInput("");
    } else if (isIdleOrDone && onStart && model && mode) {
      // Start a new run
      onStart({
        prompt: trimmed,
        model,
        mode,
        targetImageDataUrl: effectivePhase === "idle" ? uploadedImage : undefined,
      });
      setInput("");
    } else if (canSend) {
      // Send revision (existing behavior)
      onSendRevision(trimmed);
      setInput("");
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  /* Whether the send/start button should be disabled */
  const buttonDisabled = busy || !input.trim() || (!isIdleOrDone && !canSend);

  return (
    <Panel
      title="Chat"
      componentName="ChatPanel"
      icon={<MessageSquare size={15} className="text-accent" />}
      className="flex flex-col"
      contentClassName="min-h-0 flex-1 flex flex-col overflow-visible p-0"
    >
      {/* Messages area */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 pt-4"
      >
        {messages.length === 0 ? (
          <div className="flex flex-col items-center gap-4 py-8">
            {isIdle && onUploadedImageChange ? (
              <>
                <p className="text-center text-sm text-slate-500">
                  Upload a target image or let the agent generate one
                </p>
                <ImageUpload image={uploadedImage ?? null} onImageChange={handleImageChange} />
              </>
            ) : (
              <p className="text-center text-sm text-slate-600">
                Messages will appear here as the agent works...
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 pb-2">
            {messages.map((msg) => (
              <ChatMessageComponent
                key={msg.id}
                message={msg}
                imageSrc={resolveImage?.(msg)}
              />
            ))}
            {/* Persistent progress indicator: shown for the whole active run */}
            {effectivePhase === "running" && (
              <div className="flex items-center gap-2 px-3 py-2 text-sm text-slate-400">
                <Loader2 size={14} className="animate-spin text-accent" />
                <span>{progressLabel}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom bar — pinned outside scrollable area */}
      <div className="relative border-t border-edge px-4 py-3">
        {/* Done-state row: clarify that sending continues, offer a fresh start */}
        {effectivePhase === "done" && onNewSketch && (
          <div className="flex items-center justify-between pb-2">
            <span className="text-xs text-slate-500">Sending continues this sketch</span>
            <button
              type="button"
              onClick={onNewSketch}
              className="flex items-center gap-1.5 rounded-lg border border-edge px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:border-accent/50 hover:text-accent"
            >
              <Plus size={13} />
              New sketch
            </button>
          </div>
        )}

        {/* Settings row — shown when not actively running */}
        {isIdleOrDone && onModelChange && onModeChange && model && mode && (
          <div className="flex items-center gap-2 pb-2">
            <ModelMenu model={model} onChange={onModelChange} disabled={!isIdleOrDone} />
            <ModeToggle mode={mode} onChange={onModeChange} disabled={!isIdleOrDone} />
          </div>
        )}

        {/* Input row */}
        <div className="flex items-stretch gap-2">
          <div className="relative min-w-0 flex-1">
            <textarea
              ref={inputRef}
              rows={3}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={!inputEnabled}
              placeholder={placeholder}
              className="h-full w-full resize-none rounded-lg border border-edge bg-ink px-3 py-2 pr-9 text-sm text-slate-200 placeholder-slate-600 outline-none transition focus:border-accent/50 disabled:cursor-not-allowed disabled:opacity-50"
            />
            {/* Help tip button — overlaid inside textarea, bottom-right */}
            {input.trim() === "" && (
              <>
                <div className="absolute bottom-2 right-2">
                  <button
                    type="button"
                    onClick={() => setShowTip((v) => !v)}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 transition hover:text-accent"
                  >
                    <HelpCircle size={14} />
                  </button>
                  {showTip && (
                    <>
                      <div
                        className="fixed inset-0 z-20"
                        onClick={() => setShowTip(false)}
                      />
                      <div className="absolute bottom-full mb-1 right-0 rounded-lg border border-edge bg-panel2 shadow-xl p-3 text-xs text-slate-300 w-72 z-30">
                        <p className="font-medium text-slate-200 mb-1">Try:</p>
                        <ul className="list-disc list-inside space-y-1">
                          <li>&quot;a glowing sun over a calm sea&quot;</li>
                          <li>&quot;geometric patterns in neon colors&quot;</li>
                          <li>&quot;a forest with falling leaves&quot;</li>
                        </ul>
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
          <button
            onClick={handleSend}
            disabled={buttonDisabled}
            className="flex w-9 items-center justify-center rounded-lg border border-edge bg-ink text-slate-400 transition hover:border-accent/50 hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isIdleOrDone ? <Play size={15} /> : <Send size={15} />}
          </button>
        </div>
      </div>
    </Panel>
  );
}
