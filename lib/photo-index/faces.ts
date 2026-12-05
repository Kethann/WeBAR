import "server-only";
import { existsSync } from "node:fs";
import path from "node:path";
import { dataPath } from "@/lib/data-path";
import type { InferenceSession, Tensor } from "onnxruntime-node";

/**
 * Zero-API-cost face pipeline, all on our own CPU:
 *   YuNet (MIT)            → face boxes + 5 landmarks
 *   5-point similarity warp → 112×112 aligned crop (ArcFace template)
 *   AuraFace v1 (Apache-2) → 512-d L2-normalised identity embedding
 */
const MODEL_DIR = process.env.FACE_MODELS_DIR ?? dataPath(".models");
const DET = path.join(MODEL_DIR, "yunet.onnx");
const REC = path.join(MODEL_DIR, "auraface.onnx");
const DET_SIZE = 640;
export const MIN_FACE_CONFIDENCE = 0.75;
const MIN_FACE_PX = 36; // ignore tiny background faces
const MAX_FACES = 24;

export interface Face {
  /** in the working image's pixels */
  box: { x: number; y: number; w: number; h: number };
  /** normalised 0–1 */
  bbox: { x: number; y: number; width: number; height: number };
  score: number;
  landmarks: [number, number][];
  embedding: Float32Array;
}

export interface RgbImage {
  data: Buffer;
  width: number;
  height: number;
}

export function facesAvailable(): boolean {
  return existsSync(DET) && existsSync(REC);
}

type Sessions = { det: InferenceSession; rec: InferenceSession; ort: typeof import("onnxruntime-node") };
const g = globalThis as { __faceSessions?: Promise<Sessions> };

function sessions(): Promise<Sessions> {
  g.__faceSessions ??= (async () => {
    const ort = await import("onnxruntime-node");
    const opts: InferenceSession.SessionOptions = { graphOptimizationLevel: "all", logSeverityLevel: 3, intraOpNumThreads: Number(process.env.FACE_THREADS ?? 2) };
    const [det, rec] = await Promise.all([ort.InferenceSession.create(DET, opts), ort.InferenceSession.create(REC, opts)]);
    return { det, rec, ort };
  })().catch((e: unknown) => {
    g.__faceSessions = undefined;
    throw e;
  });
  return g.__faceSessions;
}

const sigmoidClamp = (v: number) => Math.min(1, Math.max(0, v));

function iou(a: Face["box"], b: Face["box"]): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

/** Letterboxes the image into 640×640 BGR (YuNet's input) and decodes its three stride heads. */
async function detect(img: RgbImage, s: Sessions): Promise<Omit<Face, "embedding" | "bbox">[]> {
  const sharp = (await import("sharp")).default;
  const scale = DET_SIZE / Math.max(img.width, img.height);
  const rw = Math.max(1, Math.round(img.width * scale));
  const rh = Math.max(1, Math.round(img.height * scale));
  const small = await sharp(img.data, { raw: { width: img.width, height: img.height, channels: 3 } })
    .resize(rw, rh, { fit: "fill" })
    .extend({ right: DET_SIZE - rw, bottom: DET_SIZE - rh, background: { r: 0, g: 0, b: 0 } })
    .raw()
    .toBuffer();
  const plane = DET_SIZE * DET_SIZE;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = small[i * 3 + 2]!; // B
    input[plane + i] = small[i * 3 + 1]!; // G
    input[2 * plane + i] = small[i * 3]!; // R
  }
  const out = await s.det.run({ input: new s.ort.Tensor("float32", input, [1, 3, DET_SIZE, DET_SIZE]) });
  const t = (name: string) => (out[name] as Tensor).data as Float32Array;

  const found: Omit<Face, "embedding" | "bbox">[] = [];
  for (const stride of [8, 16, 32]) {
    const cls = t(`cls_${stride}`);
    const obj = t(`obj_${stride}`);
    const bbox = t(`bbox_${stride}`);
    const kps = t(`kps_${stride}`);
    const cols = DET_SIZE / stride;
    for (let idx = 0; idx < cls.length; idx++) {
      const score = Math.sqrt(sigmoidClamp(cls[idx]!) * sigmoidClamp(obj[idx]!));
      if (score < MIN_FACE_CONFIDENCE) continue;
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const cx = (c + bbox[idx * 4]!) * stride;
      const cy = (r + bbox[idx * 4 + 1]!) * stride;
      const w = Math.exp(bbox[idx * 4 + 2]!) * stride;
      const h = Math.exp(bbox[idx * 4 + 3]!) * stride;
      const box = { x: (cx - w / 2) / scale, y: (cy - h / 2) / scale, w: w / scale, h: h / scale };
      if (Math.min(box.w, box.h) < MIN_FACE_PX) continue;
      const landmarks: [number, number][] = [];
      for (let k = 0; k < 5; k++) landmarks.push([((kps[idx * 10 + 2 * k]! + c) * stride) / scale, ((kps[idx * 10 + 2 * k + 1]! + r) * stride) / scale]);
      found.push({ box, score, landmarks });
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept: typeof found = [];
  for (const f of found) {
    if (kept.every((k) => iou(k.box, f.box) < 0.3)) kept.push(f);
    if (kept.length >= MAX_FACES) break;
  }
  return kept;
}

// ArcFace 112×112 reference points: left eye, right eye, nose, left mouth, right mouth (image left→right).
const TEMPLATE: [number, number][] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/** Least-squares similarity transform (scale + rotation + shift) from landmarks to the template. */
function similarity(src: [number, number][]) {
  const n = src.length;
  let msx = 0, msy = 0, mdx = 0, mdy = 0;
  for (let i = 0; i < n; i++) {
    msx += src[i]![0]; msy += src[i]![1]; mdx += TEMPLATE[i]![0]; mdy += TEMPLATE[i]![1];
  }
  msx /= n; msy /= n; mdx /= n; mdy /= n;
  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i]![0] - msx, sy = src[i]![1] - msy;
    const dx = TEMPLATE[i]![0] - mdx, dy = TEMPLATE[i]![1] - mdy;
    num1 += sx * dx + sy * dy;
    num2 += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
  const a = num1 / (den || 1);
  const b = num2 / (den || 1);
  return { a, b, tx: mdx - (a * msx - b * msy), ty: mdy - (b * msx + a * msy) };
}

/** Warps one face into the 112×112 RGB crop the recogniser expects, normalised to [-1, 1], CHW. */
function alignedCrop(img: RgbImage, lm: [number, number][], out: Float32Array, offset: number) {
  const { a, b, tx, ty } = similarity(lm);
  const det = a * a + b * b || 1;
  const plane = 112 * 112;
  for (let v = 0; v < 112; v++) {
    for (let u = 0; u < 112; u++) {
      const du = u - tx, dv = v - ty;
      const x = (a * du + b * dv) / det;
      const y = (-b * du + a * dv) / det;
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const fx = x - x0, fy = y - y0;
      const o = v * 112 + u;
      for (let ch = 0; ch < 3; ch++) {
        const px = (xx: number, yy: number) =>
          xx < 0 || yy < 0 || xx >= img.width || yy >= img.height ? 0 : img.data[(yy * img.width + xx) * 3 + ch]!;
        const val =
          px(x0, y0) * (1 - fx) * (1 - fy) + px(x0 + 1, y0) * fx * (1 - fy) + px(x0, y0 + 1) * (1 - fx) * fy + px(x0 + 1, y0 + 1) * fx * fy;
        out[offset + ch * plane + o] = (val - 127.5) / 127.5;
      }
    }
  }
}

function l2(v: Float32Array): Float32Array {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  return v.map((x) => x / n);
}

/** Faces with identity embeddings. Returns [] when the models aren't installed. */
export async function findFaces(img: RgbImage): Promise<Face[]> {
  if (!facesAvailable()) return [];
  const s = await sessions();
  const dets = await detect(img, s);
  if (!dets.length) return [];
  const per = 3 * 112 * 112;
  const batch = new Float32Array(dets.length * per);
  dets.forEach((d, i) => alignedCrop(img, d.landmarks, batch, i * per));
  const out = await s.rec.run({ [s.rec.inputNames[0]!]: new s.ort.Tensor("float32", batch, [dets.length, 3, 112, 112]) });
  const emb = (out[s.rec.outputNames[0]!] as Tensor).data as Float32Array;
  const dim = emb.length / dets.length;
  return dets.map((d, i) => ({
    ...d,
    bbox: {
      x: Math.max(0, d.box.x / img.width),
      y: Math.max(0, d.box.y / img.height),
      width: Math.min(1, d.box.w / img.width),
      height: Math.min(1, d.box.h / img.height),
    },
    embedding: l2(emb.slice(i * dim, (i + 1) * dim)),
  }));
}

/** Embedding of the most prominent face in a selfie (for "Find my photos"). */
export async function selfieEmbedding(img: RgbImage): Promise<Float32Array | null> {
  const faces = await findFaces(img);
  if (!faces.length) return null;
  return faces.reduce((best, f) => (f.box.w * f.box.h > best.box.w * best.box.h ? f : best)).embedding;
}

export function vectorLiteral(v: Float32Array): string {
  return `[${Array.from(v, (x) => (Number.isFinite(x) ? x.toFixed(6) : "0")).join(",")}]`;
}
