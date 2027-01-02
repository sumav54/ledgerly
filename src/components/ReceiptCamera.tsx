import { useCallback, useEffect, useState } from "react";
import { Camera } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type ReceiptCameraProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCapture: (file: File) => void;
  onChoosePhoto: () => void;
};

function getCameraErrorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "Camera permission was blocked. Allow camera access in your browser settings and try again.";
    }
    if (error.name === "NotFoundError" || error.name === "OverconstrainedError") {
      return "No compatible camera was found on this device.";
    }
    if (error.name === "NotReadableError") {
      return "The camera is busy in another app. Close it and try again.";
    }
  }
  return "Could not start the camera. Check your browser permissions and try again.";
}

export function ReceiptCamera({
  open,
  onOpenChange,
  onCapture,
  onChoosePhoto,
}: ReceiptCameraProps) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const attachVideo = useCallback((element: HTMLVideoElement | null) => {
    setVideo(element);
  }, []);

  useEffect(() => {
    if (!open) {
      setCameraReady(false);
      setCameraError(null);
      return;
    }
    const activeVideo = video;
    if (!activeVideo || cameraError) return;

    let cancelled = false;
    let stream: MediaStream | null = null;

    async function startCamera(video: HTMLVideoElement) {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera access requires HTTPS or localhost.");
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" } },
        });

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        video.srcObject = stream;
        await video.play();
        if (!cancelled) setCameraReady(true);
      } catch (error) {
        stream?.getTracks().forEach((track) => track.stop());
        stream = null;
        if (!cancelled) setCameraError(getCameraErrorMessage(error));
      }
    }

    void startCamera(activeVideo);

    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
      activeVideo.srcObject = null;
    };
  }, [open, video, cameraError]);

  function capturePhoto() {
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError("The camera is not ready yet. Please wait a moment and try again.");
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      setCameraError("Could not capture the image. Please try again.");
      return;
    }

    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError("Could not capture the image. Please try again.");
          return;
        }
        onCapture(new File([blob], "receipt.jpg", { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.9,
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Scan a receipt</DialogTitle>
          <DialogDescription>Center the receipt in the camera and take a photo.</DialogDescription>
        </DialogHeader>

        {cameraError ? (
          <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            {cameraError}
          </p>
        ) : (
          <div className="relative overflow-hidden rounded-md bg-black">
            <video
              ref={attachVideo}
              autoPlay
              muted
              playsInline
              className="h-[45dvh] min-h-[180px] max-h-[420px] w-full object-contain"
            />
            {!cameraReady && (
              <p className="absolute inset-0 grid place-items-center text-sm text-white">
                Requesting camera access…
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          {cameraError ? (
            <Button type="button" variant="outline" className="h-12 w-full" onClick={onChoosePhoto}>
              Choose a photo instead
            </Button>
          ) : (
            <Button
              type="button"
              className="h-12 w-full"
              onClick={capturePhoto}
              disabled={!cameraReady}
            >
              <Camera />
              Capture photo
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
