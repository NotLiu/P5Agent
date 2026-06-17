import { Play, Square, Sparkles, Pause } from "lucide-react";
import type { ModelId, RunMode } from "../types";
import ModelMenu from "./ModelMenu";

interface PromptBarProps {
  prompt: string;
  onPromptChange: (v: string) => void;
  model: ModelId;
  onModelChange: (m: ModelId) => void;
  mode: RunMode;
  onModeChange: (m: RunMode) => void;
  phase: "idle" | "running" | "done" | "paused";
  onStart: () => void;
  onStop: () => void;
  onPause: () => void;
  onResume: () => void;
}

export default function PromptBar({
  prompt,
  onPromptChange,
  model,
  onModelChange,
  mode,
  onModeChange,
  phase,
  onStart,
  onStop,
  onPause,
  onResume,
}: PromptBarProps) {
  const running = phase === "running";
  const paused = phase === "paused";
  const active = running || paused;
  return (
    <div data-component="PromptBar" className="flex flex-wrap items-center gap-3 rounded-xl border border-edge bg-panel p-3">
      <div data-component="PromptBar.Input" className="flex flex-1 items-center gap-2 rounded-lg border border-edge bg-ink px-3 py-2">
        <Sparkles size={16} className="shrink-0 text-accent" />
        <input
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          disabled={active}
          placeholder="Describe a sketch — e.g. 'a glowing sun over a calm sea'"
          className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-60"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !running && prompt.trim()) onStart();
          }}
        />
      </div>

      <ModelMenu model={model} onChange={onModelChange} disabled={active} />

      <ModeToggle mode={mode} onChange={onModeChange} disabled={active} />

      {active && (
        paused ? (
          <button
            onClick={onResume}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500/90 px-4 py-2 text-sm font-medium text-white transition hover:bg-amber-500"
          >
            <Play size={15} /> Resume
          </button>
        ) : (
          <button
            onClick={onPause}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500/90 px-4 py-2 text-sm font-medium text-white transition hover:bg-amber-500"
          >
            <Pause size={15} /> Pause
          </button>
        )
      )}

      {active ? (
        <button
          onClick={onStop}
          className="inline-flex items-center gap-2 rounded-lg bg-red-500/90 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-500"
        >
          <Square size={15} /> Stop
        </button>
      ) : (
        <button
          onClick={onStart}
          disabled={!prompt.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-ink transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Play size={15} /> Run
        </button>
      )}
    </div>
  );
}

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
    { id: "image_grounded", label: "Image-grounded" },
    { id: "prompt_only", label: "Prompt-only" },
  ];
  return (
    <div data-component="ModeToggle" className="flex rounded-lg border border-edge bg-ink p-0.5 text-xs">
      {opts.map((o) => (
        <button
          key={o.id}
          disabled={disabled}
          onClick={() => onChange(o.id)}
          className={`rounded-md px-3 py-1.5 font-medium transition disabled:opacity-50 ${
            mode === o.id ? "bg-panel2 text-accent2" : "text-slate-400 hover:text-slate-200"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
