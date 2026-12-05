import { z } from "zod";
import { q } from "@/lib/db";

export const runtime = "nodejs";

const Body = z.object({
  projectId: z.string().uuid().nullable().optional(),
  kind: z.string().min(1).max(64),
  message: z.string().max(2000).optional(),
  meta: z.record(z.union([z.string().max(300), z.number(), z.boolean(), z.null()])).optional(),
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  const b = parsed.data;
  await q(
    "insert into public.client_telemetry (project_id, kind, message, device, meta) values ($1, $2, $3, $4, $5::jsonb)",
    [b.projectId ?? null, b.kind, b.message ?? null, (req.headers.get("user-agent") ?? "").slice(0, 300), JSON.stringify(b.meta ?? {})],
  ).catch((e: unknown) => console.error("telemetry", e));
  return new Response(null, { status: 204 });
}
