import Link from "next/link";
import { AlertTriangle, ChevronRight, Clock3, Download, Eye, HardDrive, Images, Lock, PauseCircle, Plus, Radio, Users } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { LedgerTable } from "@/components/admin/ledger-table";
import { PartnerList, type PartnerRow } from "@/components/admin/partner-list";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, EmptyState, SectionTitle, Stat } from "@/components/ui/card";
import { StorageMeter } from "@/components/ui/storage-meter";
import { requireSuperAdminPage } from "@/lib/auth";
import { formatBytes, formatInr, r2MonthlyCostInr } from "@/lib/billing";
import { q } from "@/lib/db";
import type { LedgerRow } from "@/lib/types";
import { daysUntil } from "@/lib/utils";

export const dynamic = "force-dynamic";

interface Attention {
  id: string;
  name: string;
  reason: string;
  tone: "warn" | "bad";
  icon: "storage" | "plan" | "suspended" | "locked";
}

export default async function SuperAdminHome() {
  await requireSuperAdminPage();
  await q("select public.refresh_tenant_statuses()");
  const [rows, recent, activity, month] = await Promise.all([
    q<PartnerRow>(
      `select t.id, t.name, t.slug, t.custom_domain, t.category, t.status, t.uploads_locked, t.subscription_end,
              t.storage_used_bytes, t.storage_limit_bytes, t.billing_cycle,
              coalesce(t.branding_config->>'logo_url', t.logo_url) as logo_url,
              coalesce(t.branding_config->>'primary_color', t.primary_color) as primary_color,
              (select count(*) from public.projects p where p.tenant_id = t.id)::int as projects,
              (select count(*) from public.live_events e where e.tenant_id = t.id)::int as events,
              coalesce((select sum(l.amount_inr) from public.storage_and_billing_ledger l where l.tenant_id = t.id), 0)::float8 as revenue_inr
         from public.tenants t
        order by t.created_at desc`,
    ),
    q<LedgerRow & { tenant_name: string | null }>(
      `select l.*, t.name as tenant_name from public.storage_and_billing_ledger l
         left join public.tenants t on t.id = l.tenant_id order by l.created_at desc limit 6`,
    ),
    q<{ albums_live: number; scans: number; events_live: number; photos: number; downloads: number; views: number }>(
      `select (select count(*) from public.projects where status = 'published')::int as albums_live,
              (select coalesce(sum(total_scans), 0) from public.projects)::float8 as scans,
              (select count(*) from public.live_events where public.live_event_is_public(id))::int as events_live,
              (select coalesce(sum(total_photos), 0) from public.live_events)::float8 as photos,
              (select coalesce(sum(total_downloads), 0) from public.live_events)::float8 as downloads,
              (select coalesce(sum(total_guest_views), 0) from public.live_events)::float8 as views`,
    ),
    q<{ revenue: number }>(
      "select coalesce(sum(amount_inr), 0)::float8 as revenue from public.storage_and_billing_ledger where created_at >= date_trunc('month', now())",
    ),
  ]);

  const totalUsed = rows.reduce((s, r) => s + r.storage_used_bytes, 0);
  const totalLimit = rows.reduce((s, r) => s + r.storage_limit_bytes, 0);
  const revenue = rows.reduce((s, r) => s + r.revenue_inr, 0);
  const monthlyCost = r2MonthlyCostInr(totalUsed);
  const active = rows.filter((r) => r.status === "active").length;
  const a = activity[0]!;
  const names = Object.fromEntries(recent.map((r) => [r.tenant_id, r.tenant_name ?? "Deleted partner"]));

  // What needs the super admin's attention, most urgent first.
  const attention: Attention[] = [];
  for (const r of rows) {
    const pct = r.storage_limit_bytes > 0 ? r.storage_used_bytes / r.storage_limit_bytes : 1;
    const days = daysUntil(r.subscription_end);
    if (r.status === "suspended") attention.push({ id: r.id, name: r.name, reason: "Suspended — albums offline", tone: "bad", icon: "suspended" });
    else if (days < 0) attention.push({ id: r.id, name: r.name, reason: `Plan ended ${-days} day${days === -1 ? "" : "s"} ago`, tone: "bad", icon: "plan" });
    else if (pct >= 0.95) attention.push({ id: r.id, name: r.name, reason: `Storage ${Math.round(pct * 100)}% full`, tone: "bad", icon: "storage" });
    else if (days <= 15) attention.push({ id: r.id, name: r.name, reason: `Plan ends in ${days} day${days === 1 ? "" : "s"}`, tone: "warn", icon: "plan" });
    else if (pct >= 0.8) attention.push({ id: r.id, name: r.name, reason: `Storage ${Math.round(pct * 100)}% full`, tone: "warn", icon: "storage" });
    if (r.uploads_locked) attention.push({ id: r.id, name: r.name, reason: "Uploads locked by you", tone: "warn", icon: "locked" });
  }
  attention.sort((x, y) => (x.tone === y.tone ? 0 : x.tone === "bad" ? -1 : 1));
  const iconFor = { storage: HardDrive, plan: Clock3, suspended: PauseCircle, locked: Lock };

  return (
    <>
      <PageHeader
        title="Dashboard"
       
        action={
          <ButtonLink href="/super-admin/tenants/new" className="hidden md:inline-flex">
            <Plus className="h-5 w-5" /> Add partner
          </ButtonLink>
        }
      />

      {/* 1 · Business KPIs */}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Partners" value={rows.length} sub={`${active} active · ${rows.length - active} need action`} />
        <Stat label="Revenue this month" value={formatInr(month[0]?.revenue ?? 0)} sub={`${formatInr(revenue)} all-time`} />
        <Stat label="Storage cost / month" value={formatInr(monthlyCost)} sub={`Cloudflare R2 · ${formatBytes(totalUsed)} stored`} />
        <Stat
          label="Gross margin"
          value={revenue > 0 ? `${Math.max(-999, Math.round(((revenue - monthlyCost * 12) / revenue) * 100))}%` : "—"}
          sub="All-time revenue vs. a year of storage cost"
        />
      </div>

      {/* 2 · Platform storage */}
      <Card className="mb-4">
        <SectionTitle title="Storage allotted to partners" hint={`${formatBytes(Math.max(0, totalLimit - totalUsed))} free of ${formatBytes(totalLimit)}`} />
        <StorageMeter used={totalUsed} limit={Math.max(totalLimit, 1)} />
      </Card>

      {/* 3 · Action + activity */}
      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <SectionTitle title="Needs attention" hint={attention.length ? `${attention.length} item${attention.length === 1 ? "" : "s"}` : "Everything looks healthy."} />
          {attention.length ? (
            <ul className="space-y-1.5">
              {attention.slice(0, 8).map((x, i) => {
                const Icon = iconFor[x.icon];
                return (
                  <li key={`${x.id}-${i}`}>
                    <Link href={`/super-admin/tenants/${x.id}`} className="flex items-center gap-3 rounded-2xl bg-white/5 px-3 py-2.5 transition hover:bg-white/10">
                      <span className={x.tone === "bad" ? "text-rose-300" : "text-amber-300"}>
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{x.name}</span>
                        <span className="block truncate text-xs text-white/55">{x.reason}</span>
                      </span>
                      <Badge tone={x.tone}>{x.tone === "bad" ? "Urgent" : "Soon"}</Badge>
                      <ChevronRight className="h-4 w-4 shrink-0 text-white/30" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="flex items-center gap-2 py-6 text-sm text-white/55">
              <AlertTriangle className="h-4 w-4 text-emerald-300" /> No partner is near a limit or a renewal.
            </p>
          )}
        </Card>
        <Card>
          <SectionTitle
            title="Recent payments & allotments"
            action={
              <Link href="/super-admin/ledger" className="hit relative text-sm font-semibold text-[var(--brand)]">
                All →
              </Link>
            }
          />
          <LedgerTable rows={recent} tenantNames={names} />
        </Card>
      </div>

      {/* 4 · Guest activity */}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          { icon: Images, label: "Live AR albums", value: a.albums_live },
          { icon: Eye, label: "Album scans", value: a.scans },
          { icon: Radio, label: "Live events now", value: a.events_live },
          { icon: Users, label: "Gallery visits", value: a.views },
          { icon: Download, label: "Photo downloads", value: a.downloads },
        ].map((x) => (
          <Card key={x.label} className="p-4">
            <p className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-white/50">
              <x.icon className="h-3.5 w-3.5" /> {x.label}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{x.value.toLocaleString("en-IN")}</p>
          </Card>
        ))}
      </div>

      {/* 5 · Partners */}
      <SectionTitle title="Partners" />
      {rows.length ? (
        <PartnerList rows={rows} />
      ) : (
        <EmptyState
          icon={<Users className="h-7 w-7" />}
          title="No partners yet"
          text="Add your first studio, album lab or printer. They get a login and storage in one step."
          action={
            <Link href="/super-admin/tenants/new" className="font-semibold text-[var(--brand)]">
              Add partner →
            </Link>
          }
        />
      )}
    </>
  );
}
