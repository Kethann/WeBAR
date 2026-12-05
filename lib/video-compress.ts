"use client";
/**
 * In-browser video preparation with FFmpeg.wasm (single-thread core: no special headers needed).
 *  - Already H.264 MP4 ≤1080p and small → fast remux with `-movflags +faststart` (seconds).
 *  - Otherwise → H.264 1080p/720p, AAC, CRF 23, `+faststart` for instant streaming.
 */
import type { FFmpeg } from "@ffmpeg/ffmpeg";

const CORE = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";
let ffmpegPromise: Promise<FFmpeg> | null = null;

async function getFFmpeg(): Promise<FFmpeg> {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const [{ FFmpeg }, { toBlobURL }] = await Promise.all([import("@ffmpeg/ffmpeg"), import("@ffmpeg/util")]);
      const ff = new FFmpeg();
      await ff.load({
        coreURL: await toBlobURL(`${CORE}/ffmpeg-core.js`, "text/javascript"),
        wasmURL: await toBlobURL(`${CORE}/ffmpeg-core.wasm`, "application/wasm"),
      });
      return ff;
    })().catch((e: unknown) => {
      ffmpegPromise = null;
      throw e;
    });
  }
  return ffmpegPromise;
}

export interface VideoInfo {
  width: number;
  height: number;
  duration: number;
}

export function probeVideo(file: Blob): Promise<VideoInfo> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    v.preload = "metadata";
    v.muted = true;
    v.onloadedmetadata = () => {
      resolve({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
      URL.revokeObjectURL(url);
    };
    v.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This video can't be read. Please export it as MP4 (H.264)."));
    };
    v.src = url;
  });
}

export interface PreparedVideo {
  blob: Blob;
  mode: "remux" | "transcode" | "original";
}

const MAX_INPUT_BYTES = 1.5 * 1024 ** 3;

export async function prepareVideo(
  file: File,
  opts: { maxHeight?: 720 | 1080; onProgress?: (f: number, label: string) => void } = {},
): Promise<PreparedVideo> {
  const maxH = opts.maxHeight ?? 1080;
  if (file.size > MAX_INPUT_BYTES) throw new Error("Video is larger than 1.5 GB. Please export a shorter or 1080p version first.");
  const info = await probeVideo(file);
  const shortSide = Math.min(info.width, info.height);
  const isMp4 = file.type === "video/mp4" || /\.mp4$/i.test(file.name);
  const bitrate = info.duration > 0 ? (file.size * 8) / info.duration : Infinity;
  const needsTranscode = !isMp4 || shortSide > maxH || bitrate > 12_000_000;

  let ff: FFmpeg;
  try {
    opts.onProgress?.(0, "Loading video tools…");
    ff = await getFFmpeg();
  } catch {
    // Offline / blocked CDN: still allow a reasonable MP4 straight through.
    if (isMp4 && !needsTranscode) return { blob: file, mode: "original" };
    throw new Error("Couldn't load the video compressor. Check your connection and try again.");
  }

  const inName = `in_${Date.now()}.${isMp4 ? "mp4" : "mov"}`;
  const outName = `out_${Date.now()}.mp4`;
  const onProg = ({ progress }: { progress: number }) =>
    opts.onProgress?.(Math.max(0, Math.min(1, progress)), needsTranscode ? "Compressing video…" : "Optimising for streaming…");
  ff.on("progress", onProg);
  try {
    await ff.writeFile(inName, new Uint8Array(await file.arrayBuffer()));
    const args = needsTranscode
      ? ["-i", inName, "-vf", `scale='if(gt(iw,ih),-2,min(${maxH},iw))':'if(gt(iw,ih),min(${maxH},ih),-2)'`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", outName]
      : ["-i", inName, "-c", "copy", "-movflags", "+faststart", outName];
    const code = await ff.exec(args);
    if (code !== 0) throw new Error("Video processing failed. Try exporting the video as MP4 (H.264) at 1080p.");
    const data = await ff.readFile(outName);
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    return { blob: new Blob([bytes.slice().buffer], { type: "video/mp4" }), mode: needsTranscode ? "transcode" : "remux" };
  } finally {
    ff.off("progress", onProg);
    await ff.deleteFile(inName).catch(() => undefined);
    await ff.deleteFile(outName).catch(() => undefined);
  }
}
