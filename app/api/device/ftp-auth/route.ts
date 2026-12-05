import { z } from "zod";
import { isBridge } from "@/lib/live";
import { one } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const Body = z.object({ username: z.string().max(80), password: z.string().max(200) });

/** Used only by workers/ftp-bridge.ts to check a camera's FTP login. */
export async function POST(req: Request) {
  if (!isBridge(req)) return new Response("unauthorized", { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ ok: false }, { status: 400 });
  // Stops password guessing against an event's FTP login (the bridge forwards every attempt).
  if (!(await rateLimit(`ftp:${parsed.data.username.toLowerCase()}`, 20, 10 * 60_000))) return Response.json({ ok: false }, { status: 429 });
  const ev = await one<{ id: string; ftp_password_hash: string; is_public: boolean }>(
    "select id, ftp_password_hash, public.live_event_is_public(id) as is_public from public.live_events where ftp_username = $1",
    [parsed.data.username.toLowerCase()],
  );
  if (!ev || !(await verifyPassword(parsed.data.password, ev.ftp_password_hash))) return Response.json({ ok: false }, { status: 401 });
  return Response.json({ ok: true, event_id: ev.id, accepting_photos: ev.is_public });
}
