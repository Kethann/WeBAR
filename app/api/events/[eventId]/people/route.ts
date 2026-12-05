import { HttpError, jsonError } from "@/lib/auth";
import { eventAccess, eventPeople, indexProgress } from "@/lib/people";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await ctx.params;
    const access = await eventAccess(eventId);
    if (!access) throw new HttpError(404, "Gallery not found.");
    const [people, progress] = await Promise.all([eventPeople(eventId, access.isStudio), indexProgress(eventId)]);
    return Response.json({ people, progress }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}
