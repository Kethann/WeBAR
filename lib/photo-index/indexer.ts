import "server-only";
import { one, q } from "@/lib/db";
import { eventPrefix, storage } from "@/lib/storage";
import { readCaptureInfo } from "./capture";
import { facesAvailable, findFaces, vectorLiteral } from "./faces";
import { dHash, sharpnessScore } from "./quality";

/**
 * A durable queue in Postgres: event_photos.index_status = pending → processing → done | failed.
 * Claims use FOR UPDATE SKIP LOCKED, so any number of indexer processes can share the work,
 * and a crashed worker's claim is picked up again after CLAIM_TIMEOUT.
 */
const MAX_ATTEMPTS = 3;
// A worker that dies mid-photo (crash, redeploy) loses its claim after this; a photo takes seconds, a batch < 1 min.
const CLAIM_TIMEOUT = "3 minutes";
const WORKING_PX = 1600;

interface QueuedPhoto {
  id: string;
  tenant_id: string;
  event_id: string;
  full_res_r2_key: string;
  original_filename: string | null;
  captured_at: string;
  index_attempts: number;
}

export async function claimPhotos(limit: number): Promise<QueuedPhoto[]> {
  return q<QueuedPhoto>(
    `update public.event_photos p set index_status = 'processing', index_claimed_at = now(), index_attempts = p.index_attempts + 1
      where p.id in (
        select id from public.event_photos
         where (index_status = 'pending' or (index_status = 'processing' and index_claimed_at < now() - interval '${CLAIM_TIMEOUT}'))
         order by captured_at
         limit $1
         for update skip locked)
     returning p.id, p.tenant_id, p.event_id, p.full_res_r2_key, p.original_filename, p.captured_at, p.index_attempts`,
    [limit],
  );
}

/** Capture time + camera, read straight from the upload (cheap; done at ingest so the timeline is right immediately). */
export async function applyCaptureInfo(photoId: string, buffer: Buffer, filename: string | null): Promise<void> {
  const info = await readCaptureInfo(buffer, filename);
  await q(
    "update public.event_photos set captured_at_original = coalesce($2::timestamptz, captured_at_original, captured_at), camera_make_model = coalesce($3, camera_make_model) where id = $1",
    [photoId, info.capturedAt?.toISOString() ?? null, info.camera],
  );
}

export async function indexPhoto(p: QueuedPhoto): Promise<void> {
  const store = await storage();
  const buffer = await store.getObject(p.full_res_r2_key);
  if (!buffer) {
    await q("update public.event_photos set index_status = 'failed', indexed_at = now() where id = $1", [p.id]);
    return;
  }
  const sharp = (await import("sharp")).default;
  const img = sharp(buffer, { failOn: "none" }).rotate();

  await applyCaptureInfo(p.id, buffer, p.original_filename);
  const [sharpness, hash] = await Promise.all([sharpnessScore(img), dHash(img)]);
  await q("update public.event_photos set sharpness_score = $2, phash = $3::bigint where id = $1", [p.id, sharpness, hash]);
  await q("select public.assign_burst_group($1)", [p.id]);

  let faceCount = 0;
  const already = await one<{ n: number }>("select count(*)::int as n from public.detected_faces where photo_id = $1", [p.id]);
  if (facesAvailable() && !already?.n) {
    const { data, info } = await img
      .clone()
      .resize({ width: WORKING_PX, height: WORKING_PX, fit: "inside", withoutEnlargement: true })
      .removeAlpha()
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
    const working = { data, width: info.width, height: info.height };
    const faces = await findFaces(working);
    for (const f of faces) {
      const r = await one<{ r: { cluster_id: string; needs_avatar: boolean } }>(
        "select public.match_or_create_person_cluster($1, $2, $3, $4::vector, $5::jsonb, null, null, $6::real, $7::real) as r",
        [p.tenant_id, p.event_id, p.id, vectorLiteral(f.embedding), JSON.stringify(f.bbox), Number(process.env.FACE_MATCH_THRESHOLD ?? 0.58), f.score],
      );
      if (r?.r.needs_avatar) {
        // One avatar file per person (stable key) — a better face simply overwrites it.
        const pad = Math.max(f.box.w, f.box.h) * 0.45;
        const side = Math.round(Math.max(f.box.w, f.box.h) + pad * 2);
        const left = Math.round(Math.min(Math.max(0, f.box.x + f.box.w / 2 - side / 2), Math.max(0, working.width - side)));
        const top = Math.round(Math.min(Math.max(0, f.box.y + f.box.h / 2 - side / 2), Math.max(0, working.height - side)));
        const avatar = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
          .extract({ left, top, width: Math.min(side, working.width - left), height: Math.min(side, working.height - top) })
          .resize(200, 200, { fit: "cover" })
          .webp({ quality: 82 })
          .toBuffer();
        const key = `${eventPrefix(p.tenant_id, p.event_id)}faces/${r.r.cluster_id}.webp`;
        await store.putObject(key, avatar, "image/webp");
        await q("update public.person_clusters set avatar_r2_key = $2, avatar_url = $3 where id = $1", [
          r.r.cluster_id,
          key,
          `${store.publicUrl(key)}${store.publicUrl(key).includes("?") ? "&" : "?"}v=${Date.now().toString(36)}`,
        ]);
      }
    }
    faceCount = faces.length;
  } else {
    faceCount = already?.n ?? 0;
  }
  await q("update public.event_photos set face_count = $2, index_status = 'done', indexed_at = now(), index_claimed_at = null where id = $1", [p.id, faceCount]);
}

/** Indexes up to `limit` queued photos. Returns how many it processed. */
export async function drainIndexQueue(limit = 8): Promise<number> {
  const batch = await claimPhotos(limit);
  for (const p of batch) {
    try {
      await indexPhoto(p);
    } catch (e) {
      console.error(`[photo-index] ${p.id}:`, e instanceof Error ? e.message : e);
      await q(
        "update public.event_photos set index_status = case when index_attempts >= $2 then 'failed' else 'pending' end, index_claimed_at = null where id = $1",
        [p.id, MAX_ATTEMPTS],
      ).catch(() => undefined);
    }
  }
  return batch.length;
}

// ---------- in-process runner (local mode, or a dedicated worker with PHOTO_INDEXER=on) ----------
const g = globalThis as { __photoIndexer?: { running: boolean; again: boolean } };

/** Wakes the background indexer. Cheap to call after every upload; never throws. */
export function kickIndexer(): void {
  if (!indexerEnabled()) return;
  const s = (g.__photoIndexer ??= { running: false, again: false });
  if (s.running) {
    s.again = true;
    return;
  }
  s.running = true;
  void (async () => {
    try {
      do {
        s.again = false;
        while ((await drainIndexQueue(4)) > 0) {
          /* keep going until the queue is empty */
        }
      } while (s.again);
    } catch (e) {
      console.error("[photo-index] runner stopped:", e);
    } finally {
      s.running = false;
    }
  })();
}

export function indexerEnabled(): boolean {
  const v = process.env.PHOTO_INDEXER;
  if (v === "off") return false;
  if (v === "on") return true;
  return (process.env.NEXT_PUBLIC_APP_MODE ?? "local") === "local";
}
