// Downloads the open-licence face models used for People clustering into .models/ (≈260 MB, once).
//   YuNet face detector        — MIT          (OpenCV Zoo)
//   AuraFace v1 face embedding — Apache-2.0   (fal/AuraFace-v1, commercial use allowed)
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const dir = path.join(process.cwd(), ".models");
mkdirSync(dir, { recursive: true });

const MODELS = [
  { file: "yunet.onnx", url: "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx", min: 200_000 },
  { file: "auraface.onnx", url: "https://huggingface.co/fal/AuraFace-v1/resolve/main/glintr100.onnx", min: 250_000_000 },
];

for (const m of MODELS) {
  const dest = path.join(dir, m.file);
  if (existsSync(dest) && statSync(dest).size >= m.min) {
    console.log("✓", m.file, "(already there)");
    continue;
  }
  process.stdout.write(`↓ ${m.file} … `);
  const res = await fetch(m.url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`${m.file}: HTTP ${res.status}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  if (statSync(tmp).size < m.min) throw new Error(`${m.file}: download looks incomplete`);
  renameSync(tmp, dest);
  console.log("done");
}
