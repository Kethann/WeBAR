import { HttpError, jsonError, requireCreator } from "@/lib/auth";
import { one, q } from "@/lib/db";
import { deviceFromRequest, eventPhotosPage, ingestPhoto, isBridge, isUuid, MAX_PHOTO_BYTES, PAGE_SIZE } from "@/lib/live";
import type { LiveEvent } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

type Ctx = { params: Promise<{ eventId: string }> };

async function loadEvent(id: string) {
  if (!isUuid(id)) return null;
  return one<LiveEvent & { tenant_name: string; is_public: boolean }>(
    `select e.*, t.name as tenant_name, public.live_event_is_public(e.id) as is_public
       from public.live_events e join public.tenants t on t.id = e.tenant_id where e.id = $1`,
    [id],
  );
}

/**
 * Ingest a photo. Accepted callers:
 *  - paired camera app: Authorization: Bearer <device token> (token bound to this event)
 *  - FTP bridge worker: x-bridge-secret
 *  - signed-in studio member (manual upload from the event page)
 * Body: multipart/form-data with `file`, or the raw image bytes (filename in `x-filename`).
 */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const { eventId } = await ctx.params;
    const event = await loadEvent(eventId);
    if (!event) throw new HttpError(404, "Event not found.");

    let deviceId: string | null = null;
    if (req.headers.get("authorization")?.startsWith("Bearer ")) {
      const device = await deviceFromRequest(req);
      if (!device) throw new HttpError(401, "Camera is not paired (or was disconnected).");
      if (device.event_id !== event.id) throw new HttpError(403, "This camera is paired to a different event.");
      deviceId = device.id;
    } else if (!isBridge(req)) {
      const { tenant } = await requireCreator();
      if (tenant.id !== event.tenant_id) throw new HttpError(404, "Event not found.");
    }

    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > MAX_PHOTO_BYTES + 1024 * 1024) throw new HttpError(413, "Photo is larger than 60 MB.");

    let buffer: Buffer;
    let filename: string | null = null;
    const ct = req.headers.get("content-type") ?? "";
    if (ct.startsWith("multipart/form-data")) {
      const file = (await req.formData()).get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Attach the photo as `file`.");
      buffer = Buffer.from(await file.arrayBuffer());
      filename = file.name || null;
    } else {
      buffer = Buffer.from(await req.arrayBuffer());
      const h = req.headers.get("x-filename");
      filename = h ? decodeURIComponent(h).slice(0, 200) : null;
    }

    const result = await ingestPhoto({ event, deviceId, buffer, filename, watermarkText: event.tenant_name });
    return Response.json(result, { status: result.duplicate ? 200 : 201 });
  } catch (e) {
    return jsonError(e);
  }
}

/**
 * Guests: GET ?cursor=<photoId> → { photos, next } (24 per page, newest first).
 * Studio:  GET ?ids=a,b,c → { photos: [{ id, thumb_url, full_res_url, original_filename }] } (import into an album).
 */
export async function GET(req: Request, ctx: Ctx) {
  try {
    const { eventId } = await ctx.params;
    const url = new URL(req.url);
    const event = await loadEvent(eventId);
    if (!event) throw new HttpError(404, "Event not found.");

    const ids = url.searchParams.get("ids");
    if (ids !== null) {
      const { tenant } = await requireCreator();
      if (tenant.id !== event.tenant_id) throw new HttpError(404, "Event not found.");
      const list = ids.split(",").filter(isUuid).slice(0, 60);
      const photos = list.length
        ? await q<{ id: string; thumb_url: string; full_res_url: string; original_filename: string | null }>(
            `select id, thumb_url, full_res_url, original_filename from public.event_photos
              where event_id = $1 and id = any($2::uuid[]) order by captured_at`,
            [event.id, `{${list.join(",")}}`],
          )
        : [];
      return Response.json({ photos }, { headers: { "Cache-Control": "private, no-store" } });
    }

    if (!event.is_public) throw new HttpError(410, "This gallery is not available.");
    const page = await eventPhotosPage(event.id, event.allow_full_res_download, url.searchParams.get("cursor"), PAGE_SIZE);
    return Response.json(page, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}
