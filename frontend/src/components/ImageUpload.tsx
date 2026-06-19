import { useCallback, useRef } from "react";
import { Upload, X } from "lucide-react";

interface ImageUploadProps {
  image: string | null;
  onImageChange: (dataUrl: string | null) => void;
}

const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
const MAX_SIZE_MB = 5;

export default function ImageUpload({ image, onImageChange }: ImageUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = useCallback(
    (file: File) => {
      if (!ACCEPTED_TYPES.includes(file.type)) return;
      if (file.size > MAX_SIZE_MB * 1024 * 1024) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          onImageChange(reader.result);
        }
      };
      reader.readAsDataURL(file);
    },
    [onImageChange],
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) handleFile(file);
      e.target.value = "";
    },
    [handleFile],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer.files[0];
      if (file) handleFile(file);
    },
    [handleFile],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  if (image) {
    return (
      <div className="flex flex-col items-center gap-2">
        <div className="relative">
          <img
            src={image}
            alt="Target"
            className="max-h-40 rounded-lg border border-edge object-contain"
          />
          <button
            onClick={() => onImageChange(null)}
            className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full border border-edge bg-ink text-slate-400 transition hover:border-red-500/50 hover:text-red-400"
          >
            <X size={12} />
          </button>
        </div>
        <span className="text-xs text-slate-500">Target image uploaded</span>
      </div>
    );
  }

  return (
    <div
      onClick={() => inputRef.current?.click()}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-edge px-4 py-6 text-slate-500 transition hover:border-accent/50 hover:text-slate-400"
    >
      <Upload size={20} />
      <span className="text-xs">
        Drop an image here or click to upload
      </span>
      <span className="text-[10px] text-slate-600">
        PNG, JPG, WebP &middot; max {MAX_SIZE_MB} MB
      </span>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_TYPES.join(",")}
        onChange={handleInputChange}
        className="hidden"
      />
    </div>
  );
}
