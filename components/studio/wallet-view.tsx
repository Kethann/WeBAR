"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowUpCircle, CalendarClock, ChevronRight, CreditCard, FlaskConical, HardDrive, Receipt, Sparkles, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionTitle } from "@/components/ui/card";
import { Sheet } from "@/components/ui/sheet";
import { StorageMeter } from "@/components/ui/storage-meter";
import { useToast } from "@/components/ui/toast";
import { addonQuote, EVENT_LABEL, formatBytes, formatGb, formatInr, GIB, monthsLeft, PLAN_SLABS, RECHARGE_PACKS, renewalQuote, slabById, upgradeQuote } from "@/lib/billing";
import { cn, daysUntil, formatDate } from "@/lib/utils";
import type { LedgerRow } from "@/lib/types";

type Purchase = { kind: "addon"; gb: number } | { kind: "renewal"; slabId: string; keepAddonGb: number } | { kind: "upgrade"; slabId: string };

interface OrderResponse {
  mode: "mock" | "razorpay";
  orderId: string;
  amount: number;
  currency: string;
  description: string;
  studioName: string;
  keyId?: string;
  prefill?: Record<string, string | undefined>;
  error?: string;
}

declare global {
  interface Window {
    Razorpay?: new (opts: Record<string, unknown>) => { open: () => void; on: (ev: string, cb: (r: unknown) => void) => void };
  }
}

function loadRazorpay(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Couldn't open the payment window. Check your connection."));
    document.body.appendChild(s);
  });
}

export interface WalletPlan {
  used: number;
  limit: number;
  plan: number;
  addon: number;
  bonus: number;
  slabId: string | null;
  subscriptionEnd: string;
}

export function WalletView({
  p,
  canPay,
  paymentsMode,
  brandColor,
  ledger,
}: {
  p: WalletPlan;
  canPay: boolean;
  paymentsMode: "mock" | "razorpay";
  brandColor: string;
  ledger: LedgerRow[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [mock, setMock] = useState<OrderResponse | null>(null);
  const [renewOpen, setRenewOpen] = useState(false);
  const days = daysUntil(p.subscriptionEnd);
  const ended = days < 0;
  const current = slabById(p.slabId);
  const addonGb = Math.floor(p.addon / GIB);
  const left = monthsLeft(p.subscriptionEnd);
  const bigger = PLAN_SLABS.filter((s) => s.baseGb * GIB > p.plan);

  // Renewal sheet state: defaults to "same plan, keep all extra storage".
  const [renewSlab, setRenewSlab] = useState(current?.id ?? PLAN_SLABS[0]!.id);
  const [keepGb, setKeepGb] = useState(addonGb);
  const renewQ = renewalQuote(slabById(renewSlab) ?? PLAN_SLABS[0]!, keepGb);
  const defaultQ = renewalQuote(current ?? PLAN_SLABS[0]!, addonGb);
  // A bigger plan that already covers plan + extra storage for less money.
  const betterDeal = PLAN_SLABS.find((s) => s.id !== current?.id && s.baseGb * GIB >= p.plan + p.addon && s.priceInr < defaultQ.totalInr && addonGb > 0);
  const afterRenew = (slabById(renewSlab)?.baseGb ?? 0) * GIB + Math.min(keepGb * GIB, p.addon) + p.bonus;

  async function verify(body: Record<string, string>) {
    const res = await fetch("/api/payments/razorpay/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json()) as { ok?: boolean; duplicate?: boolean; error?: string };
    if (!res.ok) throw new Error(data.error ?? "Payment could not be verified.");
    toast(data.duplicate ? "Payment already applied." : "Payment received — storage updated 🎉");
    setRenewOpen(false);
    router.refresh();
  }

  async function buy(purchase: Purchase, key: string) {
    setBusy(key);
    try {
      const res = await fetch("/api/payments/razorpay/order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(purchase) });
      const order = (await res.json()) as OrderResponse;
      if (!res.ok) throw new Error(order.error ?? "Couldn't start the payment.");
      if (order.mode === "mock") {
        setMock(order);
        return;
      }
      await loadRazorpay();
      const rz = new window.Razorpay!({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        order_id: order.orderId,
        name: order.studioName,
        description: order.description,
        prefill: order.prefill,
        theme: { color: brandColor },
        handler: (r: Record<string, string>) =>
          void verify({ razorpay_order_id: r.razorpay_order_id!, razorpay_payment_id: r.razorpay_payment_id!, razorpay_signature: r.razorpay_signature! }).catch((e: unknown) =>
            toast(e instanceof Error ? e.message : "Verification failed", "error"),
          ),
      });
      rz.on("payment.failed", () => toast("Payment failed. No money was taken.", "error"));
      rz.open();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Payment error", "error");
    } finally {
      setBusy(null);
    }
  }

  const parts = [
    { label: "Plan", value: p.plan, cls: "bg-sky-400" },
    { label: "Extra", value: p.addon, cls: "bg-[var(--brand)]" },
    { label: "Bonus", value: Math.max(0, p.bonus), cls: "bg-emerald-400" },
  ];

  return (
    <div className="space-y-6">
      {/* 1 · Plan + storage */}
      <Card className="overflow-hidden p-0">
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="p-5 md:p-6">
            <p className="flex items-center gap-2 text-sm font-semibold text-white/60"><HardDrive className="h-4 w-4" /> Your storage</p>
            <div className="mt-3"><StorageMeter used={p.used} limit={p.limit} /></div>
            <div className="mt-4 flex h-2 w-full overflow-hidden rounded-full bg-white/10" aria-hidden>
              {parts.map((x) => (x.value > 0 ? <div key={x.label} className={cn("h-full", x.cls)} style={{ width: `${(x.value / Math.max(p.limit, 1)) * 100}%` }} /> : null))}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-white/60">
              {parts.map((x) => (
                <li key={x.label} className="flex items-center gap-1.5">
                  <span className={cn("h-2 w-2 rounded-full", x.cls)} /> {x.label} <b className="tabular-nums text-white/85">{formatGb(x.value)} GB</b>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-white/45">Uploads pause at the limit. Nothing is deleted.</p>
          </div>
          <div className="flex flex-col justify-between gap-4 border-t border-white/8 bg-white/[0.03] p-5 md:border-l md:border-t-0 md:p-6">
            <div>
              <p className="flex items-center gap-2 text-sm font-semibold text-white/60"><CalendarClock className="h-4 w-4" /> {current?.label ?? "Your plan"}</p>
              <p className={cn("mt-2 text-3xl font-extrabold", ended ? "text-rose-300" : days <= 15 ? "text-amber-200" : "")}>
                {ended ? "Plan ended" : `${days} days left`}
              </p>
              <p className="text-xs text-white/55">{ended ? "Ended" : "Renews"} {formatDate(p.subscriptionEnd)}</p>
            </div>
            <div className="rounded-2xl bg-white/6 p-3.5 text-sm">
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-white/45">Next renewal</p>
              <p className="flex justify-between"><span className="text-white/60">{current?.label ?? "Plan"}</span><span className="tabular-nums">{formatInr(defaultQ.planInr)}</span></p>
              {addonGb > 0 ? (
                <p className="flex justify-between"><span className="text-white/60">Extra {addonGb} GB</span><span className="tabular-nums">{formatInr(defaultQ.addonInr)}</span></p>
              ) : null}
              <p className="mt-1.5 flex justify-between border-t border-white/10 pt-1.5 font-bold"><span>Total</span><span className="tabular-nums">{formatInr(defaultQ.totalInr)}</span></p>
            </div>
            <Button disabled={!canPay} onClick={() => { setRenewSlab(current?.id ?? PLAN_SLABS[0]!.id); setKeepGb(addonGb); setRenewOpen(true); }}>
              <Sparkles className="h-4 w-4" /> {ended ? "Renew now" : "Renew early"}
            </Button>
          </div>
        </div>
      </Card>

      {betterDeal ? (
        <button
          onClick={() => { setRenewSlab(betterDeal.id); setKeepGb(0); setRenewOpen(true); }}
          disabled={!canPay}
          className="flex w-full items-center gap-3 rounded-2xl bg-emerald-400/10 px-4 py-3 text-left text-sm text-emerald-100 ring-1 ring-emerald-400/25 transition hover:bg-emerald-400/15"
        >
          <TrendingUp className="h-5 w-5 shrink-0" />
          <span className="flex-1">
            <b>{betterDeal.label}</b> gives you {betterDeal.baseGb} GB for {formatInr(betterDeal.priceInr)} — less than renewing your plan + extra storage ({formatInr(defaultQ.totalInr)}).
          </span>
          <ChevronRight className="h-4 w-4 shrink-0" />
        </button>
      ) : null}

      {paymentsMode === "mock" ? (
        <p className="flex items-center gap-2 rounded-2xl bg-sky-400/10 px-4 py-3 text-sm text-sky-200">
          <FlaskConical className="h-4 w-4 shrink-0" /> Test mode: payments are simulated locally. No real money is charged.
        </p>
      ) : null}
      {!canPay ? <p className="text-sm text-white/55">Only the studio owner can buy storage or renew.</p> : null}

      {/* 2 · Extra storage */}
      <section>
        <SectionTitle
          title="Add extra storage"
          hint={ended ? "Renew first" : `Priced for the ${left} month${left === 1 ? "" : "s"} left`}
        />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {RECHARGE_PACKS.map((pk) => {
            const qt = addonQuote(pk.gb, p.subscriptionEnd);
            return (
              <Card key={pk.gb} className={cn("relative flex flex-col gap-2", pk.tag && "ring-1 ring-[var(--brand)]")}>
                {pk.tag ? <Badge tone="brand" className="absolute -top-2.5 right-3">{pk.tag}</Badge> : null}
                <p className="text-3xl font-extrabold">+{pk.gb} <span className="text-base font-semibold text-white/55">GB</span></p>
                <p className="text-xs text-white/50">{formatInr(qt.yearly)}/yr after</p>
                <Button className="mt-1" disabled={!canPay || ended} loading={busy === `a${pk.gb}`} onClick={() => void buy({ kind: "addon", gb: pk.gb }, `a${pk.gb}`)}>
                  {formatInr(qt.amountInr)}
                </Button>
              </Card>
            );
          })}
        </div>
      </section>

      {/* 3 · Upgrade */}
      {bigger.length && !ended ? (
        <section>
          <SectionTitle title="Upgrade plan" hint="Pay only the difference" />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {bigger.map((s) => {
              const qt = upgradeQuote(current, s, p.subscriptionEnd);
              return (
                <Card key={s.id} className="flex flex-col gap-2">
                  <p className="font-bold">{s.label}</p>
                  <p className="text-sm text-white/55">{s.baseGb} GB · {s.bestFor}</p>
                  <p className="text-xs text-white/45">Renews at {formatInr(s.priceInr)} / {s.months} months</p>
                  <Button variant="glass" className="mt-auto" disabled={!canPay || qt.amountInr < 1} loading={busy === `u${s.id}`} onClick={() => void buy({ kind: "upgrade", slabId: s.id }, `u${s.id}`)}>
                    <ArrowUpCircle className="h-4 w-4" /> Upgrade · {formatInr(qt.amountInr)}
                  </Button>
                </Card>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* 4 · History */}
      <section>
        <SectionTitle title="Billing history" />
        <Card className="p-0">
          {ledger.length === 0 ? (
            <p className="p-6 text-center text-sm text-white/55">No payments yet.</p>
          ) : (
            <ul className="divide-y divide-white/8">
              {ledger.map((l) => (
                <li key={l.id} className="flex items-center gap-3 px-5 py-3.5">
                  <Receipt className="h-5 w-5 shrink-0 text-white/40" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{EVENT_LABEL[l.event_type]}{l.storage_bytes_added ? ` · ${l.storage_bytes_added > 0 ? "+" : "−"}${formatBytes(Math.abs(l.storage_bytes_added))}` : ""}</p>
                    <p className="truncate text-xs text-white/50">{formatDate(l.created_at)} · {l.payment_gateway?.replace("_", " ") ?? "—"}{l.notes ? ` · ${l.notes}` : ""}</p>
                  </div>
                  <p className="shrink-0 font-semibold tabular-nums">{formatInr(l.amount_inr)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>

      <Sheet open={renewOpen} onClose={() => setRenewOpen(false)} title="Renew your plan">
        <div className="space-y-4">
          <div className="grid gap-2">
            {PLAN_SLABS.map((s) => (
              <button
                key={s.id}
                onClick={() => setRenewSlab(s.id)}
                className={cn("flex items-center justify-between rounded-2xl border px-4 py-3 text-left transition", renewSlab === s.id ? "border-[var(--brand)] bg-white/10" : "border-white/10 bg-white/4 hover:bg-white/8")}
              >
                <span>
                  <span className="block font-semibold">{s.label}{s.id === current?.id ? <span className="ml-2 text-xs font-medium text-white/50">current</span> : null}</span>
                  <span className="block text-xs text-white/55">{s.baseGb} GB · {s.months} months · {s.bestFor}</span>
                </span>
                <span className="font-bold tabular-nums">{formatInr(s.priceInr)}</span>
              </button>
            ))}
          </div>
          {addonGb > 0 ? (
            <div className="rounded-2xl bg-white/6 p-4">
              <p className="text-sm font-semibold">Keep extra storage</p>
              <p className="mb-3 text-xs text-white/55">You have {addonGb} GB extra. Keep it, or drop some to pay less.</p>
              <div className="flex items-center gap-3">
                <input type="range" min={0} max={addonGb} step={Math.min(10, addonGb)} value={keepGb} onChange={(e) => setKeepGb(Number(e.target.value))} className="flex-1 accent-[var(--brand)]" aria-label="Extra GB to keep" />
                <span className="w-16 text-right font-bold tabular-nums">{keepGb} GB</span>
              </div>
            </div>
          ) : null}
          <div className="space-y-1.5 rounded-2xl bg-white/6 px-4 py-3 text-sm">
            <p className="flex justify-between"><span className="text-white/60">Plan</span><span className="tabular-nums">{formatInr(renewQ.planInr)}</span></p>
            {keepGb > 0 ? <p className="flex justify-between"><span className="text-white/60">Extra {keepGb} GB</span><span className="tabular-nums">{formatInr(renewQ.addonInr)}</span></p> : null}
            <p className="flex justify-between border-t border-white/10 pt-1.5 font-bold"><span>Total</span><span className="tabular-nums">{formatInr(renewQ.totalInr)}</span></p>
            <p className={cn("text-xs", afterRenew < p.used ? "text-rose-200" : "text-white/50")}>
              Storage after renewal: {formatGb(afterRenew)} GB
              {afterRenew < p.used ? ` — less than the ${formatGb(p.used)} GB you use. Uploads will pause until you free space.` : ""}
            </p>
          </div>
          <Button size="lg" className="w-full" loading={busy === "renew"} onClick={() => void buy({ kind: "renewal", slabId: renewSlab, keepAddonGb: keepGb }, "renew")}>
            Pay {formatInr(renewQ.totalInr)}
          </Button>
        </div>
      </Sheet>

      <Sheet open={!!mock} onClose={() => setMock(null)} title="Test payment">
        {mock ? (
          <div className="space-y-4">
            <div className="rounded-3xl bg-white/6 p-5 text-center">
              <CreditCard className="mx-auto h-8 w-8 text-[var(--brand)]" />
              <p className="mt-2 text-sm text-white/60">{mock.description}</p>
              <p className="text-3xl font-extrabold">{formatInr(mock.amount / 100)}</p>
              <p className="mt-1 text-xs text-white/45">Simulated checkout · local testing only</p>
            </div>
            <Button
              size="lg"
              className="w-full"
              loading={busy === "mock"}
              onClick={async () => {
                setBusy("mock");
                try {
                  await verify({ mock_order_id: mock.orderId });
                  setMock(null);
                } catch (e) {
                  toast(e instanceof Error ? e.message : "Failed", "error");
                } finally {
                  setBusy(null);
                }
              }}
            >
              Pay {formatInr(mock.amount / 100)} (test)
            </Button>
            <Button variant="ghost" className="w-full" onClick={() => { setMock(null); toast("Payment cancelled. Nothing was charged.", "info"); }}>
              Cancel
            </Button>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
