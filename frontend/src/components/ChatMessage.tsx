import { memo } from "react";
import { Loader2 } from "lucide-react";
import type { ChatMessage as ChatMessageType } from "../types";

interface ChatMessageProps {
  message: ChatMessageType;
  /** Image resolved from message.imageRef by the parent (avoids inline copies). */
  imageSrc?: string | null;
}

const TYPE_STYLES: Record<ChatMessageType["type"], string> = {
  system: "bg-panel2 text-slate-400 border-edge",
  user: "bg-accent/15 text-accent border-accent/30 ml-auto",
  agent: "bg-panel2 text-slate-200 border-edge",
  error: "bg-red-500/10 text-red-400 border-red-500/30",
};

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function ChatMessage({ message, imageSrc }: ChatMessageProps) {
  const isUser = message.type === "user";
  const src = message.image ?? imageSrc ?? undefined;

  return (
    <div
      data-component="ChatMessage"
      className={`flex flex-col gap-1 ${isUser ? "items-end" : "items-start"}`}
    >
      <div
        className={`max-w-[85%] rounded-lg border px-3 py-2 text-sm ${TYPE_STYLES[message.type]}`}
      >
        {src && (
          <img
            src={src}
            alt="attachment"
            className="mb-2 max-h-40 rounded border border-edge object-contain"
          />
        )}
        <p className="whitespace-pre-wrap break-words">{message.content}</p>
        {message.queued && (
          <span className="mt-1 inline-flex items-center gap-1 text-xs text-slate-500">
            <Loader2 size={11} className="animate-spin" /> Queued
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 px-1">
        <span className="text-[10px] text-slate-600">{formatTime(message.timestamp)}</span>
        {message.iteration != null && (
          <span className="rounded bg-ink px-1.5 py-0.5 text-[10px] text-slate-500">
            iter {message.iteration + 1}
          </span>
        )}
      </div>
    </div>
  );
}

// Presentational + pure: memoize so a new event re-renders only the affected
// message rather than the entire chat list.
export default memo(ChatMessage);
