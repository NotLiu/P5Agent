import { Coins } from "lucide-react";

interface TokenMeterProps {
  tokens: number;
}

/** Live running total of token usage. */
export default function TokenMeter({ tokens }: TokenMeterProps) {
  return (
    <div data-component="TokenMeter" className="flex items-center gap-2 rounded-xl border border-edge bg-panel px-4 py-3">
      <Coins size={16} className="text-accent2" />
      <div className="flex flex-col leading-tight">
        <span className="text-[11px] uppercase tracking-wide text-slate-500">Tokens</span>
        <span className="font-mono text-lg font-semibold text-slate-100 tabular-nums">
          {tokens.toLocaleString()}
        </span>
      </div>
    </div>
  );
}
