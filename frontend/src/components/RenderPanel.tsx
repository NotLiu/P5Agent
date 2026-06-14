import { MonitorPlay } from "lucide-react";
import Panel from "./Panel";

interface RenderPanelProps {
  render: string | null;
  iteration: number;
}

export default function RenderPanel({ render, iteration }: RenderPanelProps) {
  return (
    <Panel
      title="Sketch Render"
      icon={<MonitorPlay size={15} className="text-accent2" />}
      right={
        render ? (
          <span className="rounded-md bg-ink px-2 py-0.5 text-xs text-slate-400">
            iteration {iteration}
          </span>
        ) : null
      }
    >
      <div className="flex h-full items-center justify-center">
        {render ? (
          <img
            src={render}
            alt={`render iteration ${iteration}`}
            className="max-h-full max-w-full rounded-lg border border-edge object-contain"
          />
        ) : (
          <p className="text-center text-sm text-slate-600">
            Rendered canvas will appear here each loop
          </p>
        )}
      </div>
    </Panel>
  );
}
