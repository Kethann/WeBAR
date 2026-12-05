import { PAYMENTS_MODE } from "@/lib/config";
import { fulfilPayment, type OrderNotes } from "@/lib/payments";

export const runtime = "nodejs";

interface WebhookPayload {
  event: string;
  payload: {
    payment?: { entity: { id: string; order_id: string; amount: number; status: string; notes?: Record<string, string> } };
    order?: { entity: { id: string; amount_paid?: number; notes?: Record<string, string> } };
  };
}

export async function POST(req: Request) {
  if (PAYMENTS_MODE !== "razorpay") return new Response("Webhooks disabled in mock mode", { status: 404 });
  const { verifyWebhookSignature } = await import("@/lib/razorpay");
  const raw = await req.text();
  const sig = req.headers.get("x-razorpay-signature") ?? "";
  if (!sig || !verifyWebhookSignature(raw, sig)) return new Response("invalid signature", { status: 401 });

  const body = JSON.parse(raw) as WebhookPayload;
  if (body.event !== "payment.captured" && body.event !== "order.paid") return Response.json({ ignored: body.event });

  const payment = body.payload.payment?.entity;
  if (!payment || payment.status !== "captured") return Response.json({ ignored: "not captured" });
  const notes = (body.payload.order?.entity.notes ?? payment.notes ?? {}) as Partial<OrderNotes>;

  try {
    const r = await fulfilPayment({ notes, paymentId: payment.id, paidPaise: payment.amount, gateway: "razorpay", orderId: payment.order_id });
    return Response.json({ ok: true, duplicate: r.duplicate });
  } catch (e) {
    console.error("razorpay webhook", e);
    // 500 → Razorpay retries; the RPC is idempotent on payment id.
    return new Response("fulfilment failed", { status: 500 });
  }
}
