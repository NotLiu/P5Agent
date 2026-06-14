import { useState } from "react";
import { Code2, Copy, Check } from "lucide-react";
import Panel from "./Panel";

interface CodePanelProps {
  code: string | null;
}

export default function CodePanel({ code }: CodePanelProps) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!code) return;
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <Panel
      title="p5.js Code"
      icon={<Code2 size={15} className="text-accent" />}
      right={
        code ? (
          <button
            onClick={copy}
            className="inline-flex items-center gap-1 rounded-md bg-ink px-2 py-1 text-xs text-slate-300 transition hover:text-white"
          >
            {copied ? <Check size={13} className="text-accent2" /> : <Copy size={13} />}
            {copied ? "Copied" : "Copy"}
          </button>
        ) : null
      }
    >
      {code ? (
        <pre className="h-full overflow-auto rounded-lg bg-ink p-3 font-mono text-xs leading-relaxed text-slate-200">
          <code>{code}</code>
        </pre>
      ) : (
        <p className="text-center text-sm text-slate-600">Generated code will appear here</p>
      )}
    </Panel>
  );
}
