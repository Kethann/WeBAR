"use client";
import type { AssetType, MediaAsset } from "@/lib/types";

export class UploadError extends Error {}

async function api<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new UploadError(data.error ?? "Upload failed. Please try again.");
  return data;
}

/**
 * Quota-checked direct upload: presign (server checks free storage) → PUT straight to
 * storage with progress → complete (server reads the exact size and commits atomically).
 */
export async function uploadAsset(args: {
  projectId: string;
  assetType: AssetType;
  blob: Blob;
  contentType: string;
  targetIndex?: number | null;
  vitEmbedding?: number[] | null;
  trackability?: number | null;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<MediaAsset> {
  const { url, key, headers } = await api<{ url: string; key: string; headers: Record<string, string> }>("/api/upload/presign", {
    projectId: args.projectId,
    assetType: args.assetType,
    contentType: args.contentType,
    size: args.blob.size,
  });

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && args.onProgress?.(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadError(`Upload failed (${xhr.status}).`)));
    xhr.onerror = () => reject(new UploadError("Network error during upload. Check your connection and retry."));
    xhr.onabort = () => reject(new UploadError("Upload cancelled."));
    args.signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(args.blob);
  });

  const { asset } = await api<{ asset: MediaAsset }>("/api/upload/complete", {
    projectId: args.projectId,
    key,
    assetType: args.assetType,
    targetIndex: args.targetIndex ?? null,
    vitEmbedding: args.vitEmbedding ?? null,
    trackability: args.trackability ?? null,
  });
  return asset;
}

export async function deleteAsset(id: string): Promise<void> {
  const res = await fetch(`/api/assets/${id}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new UploadError(data.error ?? "Could not remove the file.");
  }
}
