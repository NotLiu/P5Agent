import { useState } from "react";
import { ChevronDown, Cpu } from "lucide-react";
import type { ModelId } from "../types";

interface ModelEntry {
  id: ModelId;
  label: string;
  short: string;
  hint: string;
  provider: string;
}

const MODELS: ModelEntry[] = [
  // Anthropic
  { id: "claude-opus", label: "Claude Opus", short: "Opus", hint: "highest quality", provider: "Anthropic" },
  { id: "claude-sonnet", label: "Claude Sonnet", short: "Sonnet", hint: "balanced", provider: "Anthropic" },
  { id: "claude-haiku", label: "Claude Haiku", short: "Haiku", hint: "cheapest / fastest", provider: "Anthropic" },
  // Opencode Go
  { id: "minimax-m3", label: "MiniMax M3", short: "M3", hint: "fast", provider: "Opencode Go" },
  { id: "minimax-m2.7", label: "MiniMax M2.7", short: "M2.7", hint: "fast", provider: "Opencode Go" },
  { id: "minimax-m2.5", label: "MiniMax M2.5", short: "M2.5", hint: "fast", provider: "Opencode Go" },
  { id: "qwen3.7-max", label: "Qwen 3.7 Max", short: "Q3.7M", hint: "reasoning", provider: "Opencode Go" },
  { id: "qwen3.7-plus", label: "Qwen 3.7 Plus", short: "Q3.7+", hint: "balanced", provider: "Opencode Go" },
  { id: "qwen3.6-plus", label: "Qwen 3.6 Plus", short: "Q3.6+", hint: "balanced", provider: "Opencode Go" },
];

interface ModelMenuProps {
  model: ModelId;
  onChange: (m: ModelId) => void;
  disabled?: boolean;
}

/** Model routing menu with provider groups. */
export default function ModelMenu({ model, onChange, disabled }: ModelMenuProps) {
  const [open, setOpen] = useState(false);
  const current = MODELS.find((m) => m.id === model) ?? MODELS[1];

  // Group models by provider, preserving insertion order.
  const grouped: { provider: string; items: ModelEntry[] }[] = [];
  for (const m of MODELS) {
    const last = grouped[grouped.length - 1];
    if (last && last.provider === m.provider) {
      last.items.push(m);
    } else {
      grouped.push({ provider: m.provider, items: [m] });
    }
  }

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
          <ul className="absolute bottom-full right-0 z-20 mb-1 w-56 max-h-80 overflow-y-auto rounded-lg border border-edge bg-panel2 shadow-xl">
            {grouped.map((g) => (
              <li key={g.provider}>
                <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  {g.provider}
                </div>
                <ul>
                  {g.items.map((m) => (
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
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
