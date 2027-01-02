import { useEffect, useRef, useState } from "react";
import { Camera, ImagePlus, Trash2 } from "lucide-react";
import { signedReceiptUrl } from "@/lib/receipts";

type Props = {
  file: File | null;
  existingPath?: string | null;
  onFile: (file: File | null) => void;
  onRemoveExisting?: () => void;
};

export function ReceiptAttachment({ file, existingPath, onFile, onRemoveExisting }: Props) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [existingPreview, setExistingPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!existingPath) {
      setExistingPreview(null);
      return;
    }
    void signedReceiptUrl(existingPath).then(setExistingPreview).catch(() => setExistingPreview(null));
  }, [existingPath]);

  const shown = preview ?? existingPreview;
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="label-caps">Receipt photo</p>
      {shown && <img src={shown} alt="Receipt preview" className="mt-3 max-h-56 w-full rounded-md object-contain bg-muted" />}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => cameraRef.current?.click()} className="rounded-md border px-3 py-2 text-sm"><Camera className="mr-1 inline size-4" />Camera</button>
        <button type="button" onClick={() => galleryRef.current?.click()} className="rounded-md border px-3 py-2 text-sm"><ImagePlus className="mr-1 inline size-4" />Gallery</button>
        {(file || existingPath) && <button type="button" onClick={() => { onFile(null); onRemoveExisting?.(); }} className="rounded-md border border-destructive px-3 py-2 text-sm text-destructive"><Trash2 className="mr-1 inline size-4" />Remove</button>}
      </div>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const value = e.target.files?.[0]; if (value) onFile(value); e.target.value = ""; }} />
      <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const value = e.target.files?.[0]; if (value) onFile(value); e.target.value = ""; }} />
    </div>
  );
}
