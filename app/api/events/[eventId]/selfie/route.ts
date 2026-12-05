import { HttpError, jsonError } from "@/lib/auth";
import { one } from "@/lib/db";
import { eventAccess, type Person } from "@/lib/people";
import { facesAvailable, selfieEmbedding, vectorLiteral } from "@/lib/photo-index/faces";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const MAX_SELFIE_BYTES = 12 * 1024 * 1024;
const SELFIE_MATCH = Number(process.env.SELFIE_MATCH_THRESHOLD ?? 0.5);

/** "Find my photos": matches a selfie to the event's people. The selfie is never stored. */
export async function POST(req: Request, ctx: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await ctx.params;
    const access = await eventAccess(eventId);
    if (!access) throw new HttpError(404, "Gallery not found.");
    if (!facesAvailable()) throw new HttpError(503, "Face search isn't switched on for this gallery yet.");
    if (!(await rateLimit(`selfie:${clientIp(req)}`, 8, 60_000))) throw new HttpError(429, "Too many tries. Wait a minute and try again.");

    const form = await req.formData().catch(() => null);
    const file = form?.get("selfie");
    if (!(file instanceof File) || !file.size) throw new HttpError(400, "Take or choose a selfie first.");
    if (file.size > MAX_SELFIE_BYTES) throw new HttpError(413, "That photo is too large.");

    const sharp = (await import("sharp")).default;
    let img: { data: Buffer; width: number; height: number };
    try {
      const { data, info } = await sharp(Buffer.from(await file.arrayBuffer()), { failOn: "error" })
        .rotate()
        .resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
        .removeAlpha()
        .toColourspace("srgb")
        .raw()
        .toBuffer({ resolveWithObject: true });
      img = { data, width: info.width, height: info.height };
    } catch {
      throw new HttpError(415, "Couldn't read that photo. Try a JPEG or PNG.");
    }
    const emb = await selfieEmbedding(img);
    if (!emb) return Response.json({ person: null, reason: "no_face" });

    // Exact search over this event's people (centroid + saved looks) — a few hundred rows at most.
    const best = await one<Person & { sim: number }>(
      `select c.id, c.label, c.role_tag, c.avatar_url, c.photo_count, c.is_hidden,
              greatest(1 - (c.centroid_embedding <=> $2::vector),
                       coalesce((select max(1 - ((e.value)::text::vector(512) <=> $2::vector)) from jsonb_array_elements(c.exemplar_embeddings) e), -1))::float8 as sim
         from public.person_clusters c
        where c.event_id = $1 and not c.is_hidden and c.avatar_url is not null
        order by sim desc limit 1`,
      [eventId, vectorLiteral(emb)],
    );
    if (!best || best.sim < SELFIE_MATCH) return Response.json({ person: null, reason: "no_match" });
    const { sim: _sim, ...person } = best;
    void _sim;
    return Response.json({ person });
  } catch (e) {
    return jsonError(e);
  }
}
