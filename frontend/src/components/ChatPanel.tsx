import { useEffect, useRef, useState } from "react";
import { MessageSquare, Send } from "lucide-react";
import Panel from "./Panel";
import ChatMessageComponent from "./ChatMessage";
import ImageUpload from "./ImageUpload";
import type { ChatMessage, RunMode } from "../types";

interface ChatPanelProps {
  messages: ChatMessage[];
  onSendRevision: (message: string) => void;
  canSend: boolean;
  isIdle?: boolean;
  mode?: RunMode;
  uploadedImage?: string | null;
  onUploadedImageChange?: (dataUrl: string | null) => void;
}

export default function ChatPanel({ messages, onSendRevision, canSend, isIdle, mode, uploadedImage, onUploadedImageChange }: ChatPanelProps) {
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed || !canSend) return;
    onSendRevision(trimmed);
    setInput("");
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <Panel
      title="Chat"
      componentName="ChatPanel"
      icon={<MessageSquare size={15} className="text-accent" />}
      className="flex flex-col"
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          className="-mx-4 -mt-4 flex-1 overflow-y-auto px-4 pt-4"
        >
          {messages.length === 0 ? (
            <div className="flex flex-col items-center gap-4 py-8">
              {isIdle && mode === "image_grounded" && onUploadedImageChange ? (
                <>
                  <p className="text-center text-sm text-slate-500">
                    Upload a target image or let the agent generate one
                  </p>
                  <ImageUpload image={uploadedImage ?? null} onImageChange={onUploadedImageChange} />
                </>
              ) : (
                <p className="text-center text-sm text-slate-600">
                  Messages will appear here as the agent works...
                </p>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-3 pb-2">
              {messages.map((msg) => (
                <ChatMessageComponent key={msg.id} message={msg} />
              ))}
            </div>
          )}
        </div>

        <div className="-mx-4 -mb-4 border-t border-edge px-4 py-3">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={!canSend}
              placeholder={canSend ? "Send a revision..." : "Start a run to chat"}
              className="min-w-0 flex-1 rounded-lg border border-edge bg-ink px-3 py-2 text-sm text-slate-200 placeholder-slate-600 outline-none transition focus:border-accent/50 disabled:cursor-not-allowed disabled:opacity-50"
            />
            <button
              onClick={handleSend}
              disabled={!canSend || !input.trim()}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-edge bg-ink text-slate-400 transition hover:border-accent/50 hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send size={15} />
            </button>
          </div>
        </div>
      </div>
    </Panel>
  );
}
