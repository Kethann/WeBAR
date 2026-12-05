import { one } from "@/lib/db";
import { isUuid, photosNewerThan } from "@/lib/live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const POLL_MS = 2500;
const LIFETIME_MS = 240_000; // close before the platform limit; EventSource reconnects with Last-Event-ID

/**
 * Server-Sent Events: pushes newly captured photos to the guest gallery.
 * Resumes from `Last-Event-ID` (or ?since=<photoId>) so reconnects never miss or repeat a photo.
 */
export async function GET(req: Request, ctx: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await ctx.params;
  if (!isUuid(eventId)) return new Response("Not found", { status: 404 });
  const ev = await one<{ allow_full_res_download: boolean; is_public: boolean }>(
    "select allow_full_res_download, public.live_event_is_public(id) as is_public from public.live_events where id = $1",
    [eventId],
  );
  if (!ev?.is_public) return new Response("Not found", { status: 404 });

  const url = new URL(req.url);
  let since = req.headers.get("last-event-id") || url.searchParams.get("since");
  if (!isUuid(since)) since = null;
  if (!since) {
    const latest = await one<{ id: string }>("select id from public.event_photos where event_id = $1 order by captured_at desc, id desc limit 1", [eventId]);
    since = latest?.id ?? "";
  }

  const enc = new TextEncoder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const started = Date.now();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (s: string) => {
        if (!closed) controller.enqueue(enc.encode(s));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      req.signal.addEventListener("abort", close);
      send("retry: 3000\n\n");

      const tick = async () => {
        if (closed) return;
        try {
          const fresh = await photosNewerThan(eventId, ev.allow_full_res_download, since || null);
          if (fresh.length) {
            since = fresh[0]!.id;
            send(`id: ${since}\nevent: photos\ndata: ${JSON.stringify(fresh)}\n\n`);
          } else {
            send(": ping\n\n");
          }
        } catch {
          send(": retry\n\n");
        }
        if (Date.now() - started > LIFETIME_MS) return close();
        timer = setTimeout(() => void tick(), POLL_MS);
      };
      timer = setTimeout(() => void tick(), POLL_MS);
    },
    cancel() {
      closed = true;
      clearTimeout(timer);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
