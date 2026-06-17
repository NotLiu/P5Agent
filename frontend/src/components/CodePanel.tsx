import { useState, useRef, useEffect, useCallback } from "react";
import { Code2, Copy, Check, Pencil, Eye } from "lucide-react";
import Panel from "./Panel";

interface CodePanelProps {
  code: string | null;
  onCodeEdit?: (code: string) => void;
  editable?: boolean;
}

export default function CodePanel({ code, onCodeEdit, editable = false }: CodePanelProps) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(code ?? "");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Sync draft when code changes from external source (agent events).
  useEffect(() => {
    if (!editing) setDraft(code ?? "");
  }, [code, editing]);

  const copy = async () => {
    const text = editing ? draft : code;
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const commitEdit = useCallback(() => {
    setEditing(false);
    if (draft !== code && onCodeEdit) {
      onCodeEdit(draft);
    }
  }, [draft, code, onCodeEdit]);

  const startEditing = () => {
    setEditing(true);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Ctrl/Cmd+Enter to commit edit
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      commitEdit();
    }
    // Escape to cancel
    if (e.key === "Escape") {
      setEditing(false);
      setDraft(code ?? "");
    }
  };

  return (
    <Panel
      title="p5.js Code"
      componentName="CodePanel"
      icon={<Code2 size={15} className="text-accent" />}
      right={
        <div className="flex items-center gap-1">
          {editable && code && !editing && (
            <button
              onClick={startEditing}
              className="inline-flex items-center gap-1 rounded-md bg-ink px-2 py-1 text-xs text-slate-300 transition hover:text-white"
              title="Edit code"
            >
              <Pencil size={13} /> Edit
            </button>
          )}
          {editing && (
            <button
              onClick={commitEdit}
              className="inline-flex items-center gap-1 rounded-md bg-accent2/20 px-2 py-1 text-xs text-accent2 transition hover:bg-accent2/30"
              title="Apply changes (Ctrl+Enter)"
            >
              <Eye size={13} /> Apply
            </button>
          )}
          {(code || editing) && (
            <button
              onClick={copy}
              className="inline-flex items-center gap-1 rounded-md bg-ink px-2 py-1 text-xs text-slate-300 transition hover:text-white"
            >
              {copied ? <Check size={13} className="text-accent2" /> : <Copy size={13} />}
              {copied ? "Copied" : "Copy"}
            </button>
          )}
        </div>
      }
    >
      <div className="relative h-full w-full min-h-0">
        {editing ? (
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitEdit}
            onKeyDown={handleKeyDown}
            className="absolute inset-0 resize-none rounded-lg bg-ink p-3 font-mono text-xs leading-relaxed text-slate-200 focus:outline-none focus:ring-1 focus:ring-accent/50"
            spellCheck={false}
          />
        ) : code ? (
          <pre
            className="absolute inset-0 overflow-auto rounded-lg bg-ink p-3 font-mono text-xs leading-relaxed text-slate-200 cursor-text"
            onClick={editable ? startEditing : undefined}
          >
            <code>{code}</code>
          </pre>
        ) : (
          <p className="text-center text-sm text-slate-600">Generated code will appear here</p>
        )}
      </div>
    </Panel>
  );
}
