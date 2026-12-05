import { z } from "zod";
import { HttpError, jsonError, requireCreator } from "@/lib/auth";
import { one, pgFloatArray, pgRaised } from "@/lib/db";
import { storage, tenantProjectPrefix } from "@/lib/storage";
import type { MediaAsset } from "@/lib/types";

export const runtime = "nodejs";

const Body = z.object({
  projectId: z.string().uuid(),
  key: z.string().min(10).max(400),
  assetType: z.enum(["target_crop", "video_mp4", "vr_360_panorama", "mind_bundle", "vit_index"]),
  targetIndex: z.number().int().min(0).max(999).nullable().optional(),
  vitEmbedding: z.array(z.number().finite()).max(2048).nullable().optional(),
  trackability: z.number().int().min(1).max(5).nullable().optional(),
});

export async function POST(req: Request) {
  try {
    const { tenant } = await requireCreator();
    const body = Body.safeParse(await req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, "Invalid completion request.");
    const b = body.data;

    const prefix = `${tenantProjectPrefix(tenant.id, b.projectId)}${b.assetType}/`;
    if (!b.key.startsWith(prefix) || b.key.includes("..")) throw new HttpError(403, "Upload does not belong to this album.");

    const store = await storage();
    // Exact size comes from storage, never from the client.
    const size = await store.headSize(b.key);
    if (!size) throw new HttpError(409, "Upload not found in storage. Please retry.");

    try {
      const asset = await one<MediaAsset>(
        `select * from public.commit_uploaded_media_asset($1::uuid, $2::uuid, $3::public.asset_type, $4, $5, $6::bigint,
           $7::int, $8::float4[], $9::int)`,
        [tenant.id, b.projectId, b.assetType, b.key, store.publicUrl(b.key), size, b.targetIndex ?? null, pgFloatArray(b.vitEmbedding), b.trackability ?? null],
      );
      return Response.json({ asset });
    } catch (e) {
      // Never keep bytes we are not billing for.
      await store.deleteObject(b.key).catch(() => undefined);
      if (pgRaised(e, "QUOTA_EXCEEDED")) throw new HttpError(402, "Storage is full. Recharge to continue.");
      if (pgRaised(e, "TENANT_LOCKED")) throw new HttpError(402, "Uploads are locked. Renew your plan to continue.");
      if (pgRaised(e, "PROJECT_NOT_FOUND")) throw new HttpError(404, "Album not found.");
      throw e;
    }
  } catch (e) {
    return jsonError(e);
  }
}
