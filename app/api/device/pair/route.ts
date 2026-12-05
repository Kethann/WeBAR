import { z } from "zod";
import { HttpError, jsonError, requireCreator } from "@/lib/auth";
import { one } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const Body = z.object({
  user_code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code shown on the camera app."),
  event_id: z.string().uuid(),
  camera_label: z.string().trim().max(60).optional(),
});

/** Studio approves a waiting camera (RFC 8628 user interaction step) and links it to an event. */
export async function POST(req: Request) {
  try {
    const { tenant } = await requireCreator();
    if (!(await rateLimit(`pair:${tenant.id}`, 20, 10 * 60_000))) throw new HttpError(429, "Too many codes tried. Wait a few minutes.");
    const b = Body.parse(await req.json());
    const ev = await one<{ id: string }>("select id from public.live_events where id = $1 and tenant_id = $2", [b.event_id, tenant.id]);
    if (!ev) throw new HttpError(404, "Event not found.");
    const device = await one<{ id: string; camera_label: string | null }>(
      `update public.paired_devices
          set status = 'paired', tenant_id = $2, event_id = $3, camera_label = coalesce($4, camera_label), last_seen_at = now()
        where user_code = $1 and status = 'pending' and code_expires_at > now()
        returning id, camera_label`,
      [b.user_code, tenant.id, ev.id, b.camera_label || null],
    );
    if (!device) throw new HttpError(404, "Code not found or expired. Ask the camera to show a new code.");
    return Response.json({ device });
  } catch (e) {
    return jsonError(e);
  }
}
