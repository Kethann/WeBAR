import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { addonQuote, GIB, monthsLeft, RECHARGE_PACKS, renewalQuote, slabById, upgradeQuote } from "@/lib/billing";
import { one } from "@/lib/db";
import { localSecret } from "@/lib/session-token";
import type { BillingCycle, LedgerEvent, PaymentGateway, Tenant } from "@/lib/types";

export type Purchase =
  | { kind: "addon"; gb: number }
  | { kind: "renewal"; slabId: string; keepAddonGb: number }
  | { kind: "upgrade"; slabId: string };

export interface PricedPurchase {
  amountInr: number;
  event: LedgerEvent;
  bytes: number;
  cycle: BillingCycle | null;
  slabId: string | null;
  keepAddonBytes: number | null;
  description: string;
}

type BillingState = Pick<Tenant, "subscription_end" | "plan_slab_id" | "plan_storage_bytes" | "addon_storage_bytes">;

/** Server-side source of truth for every price, from the tenant's current plan. The client only says what it wants. */
export function pricePurchase(p: Purchase, t: BillingState, now = Date.now()): PricedPurchase | { error: string } {
  if (p.kind === "addon") {
    const pack = RECHARGE_PACKS.find((x) => x.gb === p.gb);
    if (!pack) return { error: "Unknown storage pack." };
    if (monthsLeft(t.subscription_end, now) === 0) return { error: "Your plan has ended. Renew it first, then add storage." };
    const qt = addonQuote(pack.gb, t.subscription_end, now);
    return {
      amountInr: qt.amountInr,
      event: "storage_credit_recharge",
      bytes: pack.gb * GIB,
      cycle: null,
      slabId: null,
      keepAddonBytes: null,
      description: `+${pack.gb} GB extra storage · ${qt.months} month${qt.months === 1 ? "" : "s"} (renews with plan)`,
    };
  }
  const slab = slabById(p.slabId);
  if (!slab) return { error: "Unknown plan." };
  if (p.kind === "renewal") {
    const owned = Math.floor(t.addon_storage_bytes / GIB);
    const keep = Math.max(0, Math.min(owned, Math.round(p.keepAddonGb)));
    const qt = renewalQuote(slab, keep);
    return {
      amountInr: qt.totalInr,
      event: "plan_renewal",
      bytes: slab.baseGb * GIB,
      cycle: slab.cycle,
      slabId: slab.id,
      keepAddonBytes: keep >= owned ? t.addon_storage_bytes : keep * GIB,
      description: `${slab.label} renewal · ${slab.baseGb} GB${keep ? ` + ${keep} GB extra` : ""}`,
    };
  }
  if (slab.baseGb * GIB <= t.plan_storage_bytes) return { error: "Pick a plan bigger than your current one." };
  if (monthsLeft(t.subscription_end, now) === 0) return { error: "Your plan has ended. Renew on the new plan instead." };
  const qt = upgradeQuote(slabById(t.plan_slab_id), slab, t.subscription_end, now);
  return {
    amountInr: qt.amountInr,
    event: "plan_upgrade",
    bytes: slab.baseGb * GIB,
    cycle: slab.cycle,
    slabId: slab.id,
    keepAddonBytes: null,
    description: `Upgrade to ${slab.label} · ${slab.baseGb} GB for the ${qt.months} month${qt.months === 1 ? "" : "s"} left`,
  };
}

/** Everything needed to apply the payment is fixed when the order is created (signed / stored at the gateway). */
export interface OrderNotes {
  tenant_id: string;
  user_id: string;
  event: LedgerEvent;
  bytes: string;
  amount_inr: string;
  cycle?: string;
  slab_id?: string;
  keep_addon_bytes?: string;
  description: string;
}

export function notesFor(tenantId: string, userId: string, p: PricedPurchase): OrderNotes {
  return {
    tenant_id: tenantId,
    user_id: userId,
    event: p.event,
    bytes: String(p.bytes),
    amount_inr: String(p.amountInr),
    ...(p.cycle ? { cycle: p.cycle } : {}),
    ...(p.slabId ? { slab_id: p.slabId } : {}),
    ...(p.keepAddonBytes !== null ? { keep_addon_bytes: String(p.keepAddonBytes) } : {}),
    description: p.description.slice(0, 250),
  };
}

const EVENTS: LedgerEvent[] = ["storage_credit_recharge", "plan_renewal", "plan_upgrade"];

/**
 * Applies a paid order exactly once. `paymentId` is the idempotency key shared by the
 * checkout-callback path and the webhook path, whichever arrives first.
 */
export async function fulfilPayment(args: {
  notes: Partial<OrderNotes>;
  paymentId: string;
  paidPaise: number;
  gateway: PaymentGateway;
  orderId: string;
}): Promise<{ duplicate: boolean }> {
  const n = args.notes;
  const bytes = Number(n.bytes);
  const amount = Number(n.amount_inr);
  if (!n.tenant_id || !n.event || !EVENTS.includes(n.event) || !Number.isFinite(bytes) || bytes < 0 || !Number.isFinite(amount))
    throw new Error("Order details are invalid");
  if (args.paidPaise < Math.round(amount * 100)) throw new Error("Paid amount is lower than the price");

  const row = await one<{ r: { duplicate: boolean } }>(
    `select public.apply_billing_change($1::uuid, $2::public.ledger_event, $3::bigint, $4::numeric, $5::public.payment_gateway,
       $6::text, $7::text, $8::uuid, $9::public.billing_cycle, $10::text, $11::bigint) as r`,
    [
      n.tenant_id,
      n.event,
      bytes,
      args.paidPaise / 100,
      args.gateway,
      args.paymentId,
      `${n.description ?? ""} · order ${args.orderId}`,
      n.user_id || null,
      n.cycle || null,
      n.slab_id || null,
      n.keep_addon_bytes ? Number(n.keep_addon_bytes) : null,
    ],
  );
  return { duplicate: Boolean(row?.r.duplicate) };
}

// ---------- Mock gateway (local/testing) ----------
// The order id carries its own signed details, so no server-side order table is needed.

function b64(s: string): string {
  return Buffer.from(s).toString("base64url");
}

export function createMockOrder(notes: OrderNotes, amountInr: number): string {
  const body = b64(JSON.stringify({ ...notes, amount: Math.round(amountInr * 100), nonce: Date.now() }));
  const sig = createHmac("sha256", localSecret()).update(body).digest("base64url");
  return `mock_${body}.${sig}`;
}

export function readMockOrder(orderId: string): { notes: OrderNotes; amount: number; paymentId: string } | null {
  const m = /^mock_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(orderId);
  if (!m) return null;
  const expected = Buffer.from(createHmac("sha256", localSecret()).update(m[1]!).digest("base64url"));
  const given = Buffer.from(m[2]!);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const data = JSON.parse(Buffer.from(m[1]!, "base64url").toString()) as OrderNotes & { amount: number };
  // Deterministic payment id → paying the same order twice credits once.
  const paymentId = `mock_pay_${createHash("sha256").update(orderId).digest("hex").slice(0, 24)}`;
  return { notes: data, amount: data.amount, paymentId };
}
