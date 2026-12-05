import type { BillingCycle, LedgerEvent, PlanTier, TenantCategory, TenantStatus } from "./types";

export const GIB = 1024 ** 3;
/** 1 Storage Credit = 10 GiB */
export const BYTES_PER_CREDIT = 10 * GIB;

export interface PlanSlab {
  id: string;
  label: string;
  cycle: BillingCycle;
  months: number;
  baseGb: number;
  priceInr: number;
  bestFor: string;
}

export const PLAN_SLABS: PlanSlab[] = [
  { id: "starter_6m", label: "Studio · 6 months", cycle: "6_months", months: 6, baseGb: 50, priceInr: 12000, bestFor: "Wedding studios starting out" },
  { id: "studio_12m", label: "Studio · 1 year", cycle: "12_months", months: 12, baseGb: 100, priceInr: 20000, bestFor: "Busy wedding studios" },
  { id: "lab_12m", label: "Lab / Press · 1 year", cycle: "12_months", months: 12, baseGb: 500, priceInr: 45000, bestFor: "Album labs & commercial printers" },
];

export interface RechargePack {
  credits: number;
  gb: number;
  /** Price for a full year. Bought mid-plan, the studio pays only for the months left. */
  priceInr: number;
  tag?: string;
}

/** Extra storage, priced per year. Prices are server-authoritative: the order API reads from here, never from the client. */
export const RECHARGE_PACKS: RechargePack[] = [
  { credits: 5, gb: 50, priceInr: 2500 },
  { credits: 10, gb: 100, priceInr: 4500, tag: "Popular" },
  { credits: 25, gb: 250, priceInr: 10000 },
  { credits: 50, gb: 500, priceInr: 18000, tag: "Best value" },
];

/** ₹ per GB per year for extra storage — cheaper the more a studio keeps. */
export function addonRatePerGbYear(gb: number): number {
  if (gb >= 500) return 36;
  if (gb >= 250) return 40;
  if (gb >= 100) return 45;
  return 50;
}

const MONTH_MS = 30.4375 * 24 * 3600 * 1000;

/** Whole months left on the plan (rounded up, 1–24). 0 when the plan has ended. */
export function monthsLeft(subscriptionEnd: string | Date, now = Date.now()): number {
  const ms = new Date(subscriptionEnd).getTime() - now;
  if (ms <= 0) return 0;
  return Math.min(24, Math.max(1, Math.ceil(ms / MONTH_MS)));
}

export function slabById(id: string | null | undefined): PlanSlab | null {
  return PLAN_SLABS.find((s) => s.id === id) ?? null;
}

/** Extra storage bought mid-plan: pay only for the months left, then it renews with the plan. */
export function addonQuote(gb: number, subscriptionEnd: string | Date, now = Date.now()) {
  const months = Math.min(12, monthsLeft(subscriptionEnd, now));
  const yearly = Math.round(addonRatePerGbYear(gb) * gb);
  return { gb, months, yearly, amountInr: Math.round((yearly * months) / 12) };
}

/** What the next renewal costs: the plan plus whatever extra storage the studio keeps. */
export function renewalQuote(slab: PlanSlab, keepAddonGb: number) {
  const gb = Math.max(0, keepAddonGb);
  const addonInr = Math.round(addonRatePerGbYear(gb) * gb * (slab.months / 12));
  return { planInr: slab.priceInr, addonInr, addonGb: gb, totalInr: slab.priceInr + addonInr, totalGb: slab.baseGb + gb };
}

/**
 * Switching to a bigger plan mid-way, for the months left: the higher of
 * (a) the monthly price difference and (b) the extra GB at the extra-storage rate.
 * (b) keeps it fair when the bigger plan is a longer, cheaper-per-month cycle.
 */
export function upgradeQuote(from: PlanSlab | null, to: PlanSlab, subscriptionEnd: string | Date, now = Date.now()) {
  const months = monthsLeft(subscriptionEnd, now);
  const byPrice = (to.priceInr / to.months - (from ? from.priceInr / from.months : 0)) * months;
  const extraGb = Math.max(0, to.baseGb - (from?.baseGb ?? 0));
  const byStorage = (addonRatePerGbYear(extraGb) * extraGb * months) / 12;
  return { months, amountInr: Math.max(0, Math.round(Math.max(byPrice, byStorage))) };
}

export const CATEGORY_LABEL: Record<TenantCategory, string> = {
  wedding_studio: "Wedding Studios",
  album_lab: "Album Labs",
  commercial_printer: "Printers & Agencies",
};

export const PLAN_LABEL: Record<PlanTier, string> = {
  founding_common: "Founding Partner",
  core_ar: "Core AR",
  cinema_3d_commercial: "Cinema 3D",
  spatial_360_lab: "Spatial 360",
};

export const STATUS_LABEL: Record<TenantStatus, string> = {
  active: "Active",
  quota_locked: "Storage full",
  expired: "Plan expired",
  suspended: "Suspended",
};

export const EVENT_LABEL: Record<LedgerEvent, string> = {
  initial_plan_activation: "Plan activated",
  plan_renewal: "Plan renewed",
  storage_credit_recharge: "Extra storage",
  admin_storage_adjustment: "Admin adjustment",
  plan_upgrade: "Plan upgraded",
};

/** Cloudflare R2 standard storage: $0.015 / GB-month, converted at ₹93/USD */
export const R2_USD_PER_GB_MONTH = 0.015;
export const INR_PER_USD = 93;

export function r2MonthlyCostInr(usedBytes: number): number {
  return (usedBytes / GIB) * R2_USD_PER_GB_MONTH * INR_PER_USD;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function formatGb(bytes: number): string {
  const gb = bytes / GIB;
  return gb >= 100 ? gb.toFixed(0) : gb.toFixed(1);
}

export function formatInr(n: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}

export function usagePercent(used: number, limit: number): number {
  if (limit <= 0) return 100;
  return Math.min(100, Math.round((used / limit) * 1000) / 10);
}

export type UsageLevel = "ok" | "warn" | "critical" | "full";
export function usageLevel(pct: number): UsageLevel {
  if (pct >= 100) return "full";
  if (pct >= 95) return "critical";
  if (pct >= 80) return "warn";
  return "ok";
}
