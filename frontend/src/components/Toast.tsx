import { useEffect, useState } from "react";
import { X, CheckCircle2, AlertTriangle, Info } from "lucide-react";

export interface ToastData {
  id: string;
  type: "success" | "warning" | "info";
  message: string;
  autoDismissMs?: number;
}

interface ToastProps {
  toast: ToastData;
  onDismiss: (id: string) => void;
}

const ICON = {
  success: <CheckCircle2 size={16} className="text-accent2" />,
  warning: <AlertTriangle size={16} className="text-red-400" />,
  info: <Info size={16} className="text-accent" />,
} as const;

const BORDER = {
  success: "border-accent2/40",
  warning: "border-red-500/50",
  info: "border-accent/40",
} as const;

function Toast({ toast, onDismiss }: ToastProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    requestAnimationFrame(() => setVisible(true));
  }, []);

  const dismissMs = toast.autoDismissMs ?? 10_000;
  useEffect(() => {
    if (dismissMs <= 0) return;
    const id = setTimeout(() => onDismiss(toast.id), dismissMs);
    return () => clearTimeout(id);
  }, [toast.id, dismissMs, onDismiss]);

  return (
    <div
      className={`flex items-start gap-2 rounded-lg border ${BORDER[toast.type]} bg-panel px-4 py-3 shadow-lg backdrop-blur transition-all duration-300 ${
        visible ? "translate-x-0 opacity-100" : "translate-x-4 opacity-0"
      }`}
    >
      <span className="mt-0.5 shrink-0">{ICON[toast.type]}</span>
      <span className="min-w-0 flex-1 text-sm text-slate-200">{toast.message}</span>
      <button
        onClick={() => onDismiss(toast.id)}
        className="shrink-0 rounded p-0.5 text-slate-500 transition hover:text-slate-300"
      >
        <X size={14} />
      </button>
    </div>
  );
}

interface ToastContainerProps {
  toasts: ToastData[];
  onDismiss: (id: string) => void;
}

export default function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed right-4 top-4 z-50 flex w-80 flex-col gap-2">
      {toasts.map((t) => (
        <Toast key={t.id} toast={t} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
