import { useEffect, useState } from "react";
import { Download, Share2, X, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";
import { signedReceiptUrl } from "@/lib/receipts";

export function ReceiptViewer({ path, title }: { path: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [zoom, setZoom] = useState(1);

  async function refresh() {
    try {
      setUrl(await signedReceiptUrl(path));
    } catch (error) {
      console.error("Could not create signed receipt URL", error);
      toast.error(error instanceof Error ? error.message : "Could not open receipt");
    }
  }

  useEffect(() => {
    if (open) void refresh();
  }, [open, path]);

  async function download() {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `${title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-receipt.jpg`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (error) {
      console.error("Could not download receipt", error);
      toast.error("Could not download receipt");
    }
  }

  async function share() {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const file = new File([blob], "receipt.jpg", { type: "image/jpeg" });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: `${title} receipt`, files: [file] });
      } else if (navigator.share) {
        await navigator.share({ title: `${title} receipt`, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast.success("Receipt link copied");
      }
    } catch (error) {
      console.error("Could not share receipt", error);
      toast.error("Could not share receipt");
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`View receipt for ${title}`} className="rounded-md border px-2 py-1 text-xs">Receipt</button>
      {open && <div className="fixed inset-0 z-[100] grid place-items-center bg-black/95 p-4">
        <button type="button" onClick={() => setOpen(false)} aria-label="Close receipt" className="absolute right-4 top-4 text-white"><X /></button>
        <div className="absolute left-4 top-4 flex gap-2">
          <button type="button" onClick={() => setZoom((value) => Math.min(3, value + 0.25))} className="rounded-md bg-white/10 p-2 text-white"><ZoomIn /></button>
          <button type="button" onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))} className="rounded-md bg-white/10 p-2 text-white"><ZoomOut /></button>
          <button type="button" onClick={download} className="rounded-md bg-white/10 p-2 text-white"><Download /></button>
          <button type="button" onClick={share} className="rounded-md bg-white/10 p-2 text-white"><Share2 /></button>
        </div>
        {url ? <img src={url} alt={`${title} receipt`} onError={() => void refresh()} style={{ transform: `scale(${zoom})` }} className="max-h-[85dvh] max-w-[90vw] object-contain transition-transform" /> : <p className="text-white">Loading receipt…</p>}
      </div>}
    </>
  );
}
