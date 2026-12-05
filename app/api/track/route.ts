import { z } from "zod";
import { q } from "@/lib/db";

export const runtime = "nodejs";

const Body = z.object({ projectId: z.string().uuid(), kind: z.enum(["scan", "cta"]) });

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  await q("select public.increment_project_counter($1::uuid, $2)", [parsed.data.projectId, parsed.data.kind]).catch((e: unknown) =>
    console.error("track", e),
  );
  return new Response(null, { status: 204 });
}
