import type { ReactNode } from "react";

interface PanelProps {
  title: string;
  icon?: ReactNode;
  right?: ReactNode;
  className?: string;
  contentClassName?: string;
  componentName?: string;
  children: ReactNode;
}

/** Shared framed container used by every dashboard panel. */
export default function Panel({ title, icon, right, className = "", contentClassName, componentName, children }: PanelProps) {
  return (
    <section
      data-component={componentName ?? "Panel"}
      className={`flex h-full min-h-0 flex-col rounded-xl border border-edge bg-panel ${className}`}
    >
      <header className="flex items-center justify-between border-b border-edge px-4 py-2.5">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
          {icon}
          <span>{title}</span>
        </div>
        {right}
      </header>
      <div className={contentClassName ?? "min-h-0 flex-1 overflow-hidden p-4"}>{children}</div>
    </section>
  );
}
