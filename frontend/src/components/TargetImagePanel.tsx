import { Image as ImageIcon } from "lucide-react";
import Panel from "./Panel";

interface TargetImagePanelProps {
  targetImage: string | null;
  mode: "image_grounded" | "prompt_only";
}

export default function TargetImagePanel({ targetImage, mode }: TargetImagePanelProps) {
  return (
    <Panel title="Target Image" componentName="TargetImagePanel" icon={<ImageIcon size={15} className="text-accent" />}>
      <div className="flex h-full items-center justify-center">
        {mode === "prompt_only" ? (
          <Empty text="Prompt-only mode — no target image" />
        ) : targetImage ? (
          <img
            src={targetImage}
            alt="target"
            className="max-h-full max-w-full rounded-lg border border-edge object-contain"
          />
        ) : (
          <Empty text="Reference image will appear here" />
        )}
      </div>
    </Panel>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-center text-sm text-slate-600">{text}</p>;
}
