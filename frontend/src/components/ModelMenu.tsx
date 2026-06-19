import { useState } from "react";
import { ChevronDown, Cpu } from "lucide-react";
import type { ModelId } from "../types";

const MODELS: { id: ModelId; label: string; short: string; hint: string }[] = [
  { id: "claude-opus", label: "Claude Opus", short: "Opus", hint: "highest quality" },
  { id: "claude-sonnet", label: "Claude Sonnet", short: "Sonnet", hint: "balanced" },
  { id: "claude-haiku", label: "Claude Haiku", short: "Haiku", hint: "cheapest / fastest" },
];

interface ModelMenuProps {
  model: ModelId;
  onChange: (m: ModelId) => void;
  disabled?: boolean;
}

/** Simple model routing menu (Claude tiers). */
export default function ModelMenu({ model, onChange, disabled }: ModelMenuProps) {
  const [open, setOpen] = useState(false);
  const current = MODELS.find((m) => m.id === model) ?? MODELS[1];

  return (
    <div data-component="ModelMenu" className="relative">
      <button
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-edge bg-ink px-3 text-sm text-slate-200 transition hover:border-accent/50 disabled:opacity-50"
      >
        <Cpu size={15} className="text-accent" />
        {current.short}
        <ChevronDown size={14} className="text-slate-500" />
      </button>

      {open && !disabled && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <ul className="absolute bottom-full right-0 z-20 mb-1 w-52 overflow-hidden rounded-lg border border-edge bg-panel2 shadow-xl">
            {MODELS.map((m) => (
              <li key={m.id}>
                <button
                  onClick={() => {
                    onChange(m.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm transition hover:bg-panel ${
                    m.id === model ? "text-accent2" : "text-slate-200"
                  }`}
                >
                  <span>{m.label}</span>
                  <span className="text-xs text-slate-500">{m.hint}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
