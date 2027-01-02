import { supabase } from "@/integrations/supabase/client";

export const receiptObjectPath = (userId: string, expenseId: string) =>
  `${userId}/${expenseId}.jpg`;

export async function compressReceipt(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare receipt image");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error("Could not compress receipt image"))),
      "image/jpeg",
      0.8,
    ),
  );
  return new File([blob], "receipt.jpg", { type: "image/jpeg" });
}

export async function uploadReceipt(
  userId: string,
  expenseId: string,
  file: File,
  onProgress?: (percent: number) => void,
) {
  onProgress?.(10);
  const compressed = await compressReceipt(file);
  onProgress?.(45);
  const path = receiptObjectPath(userId, expenseId);
  const { error } = await supabase.storage
    .from("receipts")
    .upload(path, compressed, { contentType: "image/jpeg", upsert: true });
  if (error) throw error;
  onProgress?.(100);
  return path;
}

export async function removeReceipt(path: string) {
  const { error } = await supabase.storage.from("receipts").remove([path]);
  if (error) throw error;
}

export async function signedReceiptUrl(path: string) {
  const { data, error } = await supabase.storage
    .from("receipts")
    .createSignedUrl(path, 60);
  if (error) throw error;
  return data.signedUrl;
}
