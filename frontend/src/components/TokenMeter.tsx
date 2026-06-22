import { useEffect, useRef, useState } from "react";
import { Coins } from "lucide-react";

interface TokenMeterProps {
  tokens: number;
}

/** Live running total of token usage with smooth count-up animation. */
export default function TokenMeter({ tokens }: TokenMeterProps) {
  const [displayTokens, setDisplayTokens] = useState(tokens);
  const rafRef = useRef<number>(0);
  const startRef = useRef(tokens);

  useEffect(() => {
    const start = startRef.current;
    const diff = tokens - start;
    if (diff <= 0) {
      setDisplayTokens(tokens);
      startRef.current = tokens;
      return;
    }

    const duration = 500;
    const startTime = performance.now();

    const animate = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = Math.round(start + diff * eased);
      setDisplayTokens(current);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(animate);
      } else {
        startRef.current = tokens;
      }
    };

    rafRef.current = requestAnimationFrame(animate);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [tokens]);

  return (
    <div data-component="TokenMeter" className="flex items-center gap-2 rounded-xl border border-edge bg-panel px-4 py-3">
      <Coins size={16} className="text-accent2" />
      <div className="flex flex-col leading-tight">
        <span className="text-[11px] uppercase tracking-wide text-slate-500">Tokens</span>
        <span className="font-mono text-lg font-semibold text-slate-100 tabular-nums">
          {displayTokens.toLocaleString()}
        </span>
      </div>
    </div>
  );
}
