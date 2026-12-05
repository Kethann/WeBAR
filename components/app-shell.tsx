"use client";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { LogOut, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** rendered as the round gradient centre button on phones */
  primary?: boolean;
  exact?: boolean;
}

function isActive(pathname: string, item: NavItem) {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export function AppShell({
  nav,
  brandName,
  logoUrl,
  subtitle,
  userLabel,
  children,
}: {
  nav: NavItem[];
  brandName: string;
  logoUrl: string | null;
  subtitle: string;
  userLabel: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);

  async function signOut() {
    setLeaving(true);
    if (process.env.NEXT_PUBLIC_APP_MODE === "cloud") {
      const { supabaseBrowser } = await import("@/lib/supabase/browser");
      await supabaseBrowser().auth.signOut();
    } else {
      await fetch("/api/auth/logout", { method: "POST" });
    }
    router.replace("/login");
    router.refresh();
  }

  const logo = (
    <div className="flex min-w-0 items-center gap-3">
      {logoUrl ? (
        <img src={logoUrl} alt="" className="h-10 w-10 shrink-0 rounded-2xl object-cover" />
      ) : (
        <div className="bg-brand-gradient text-on-brand grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-lg font-extrabold">
          {brandName.slice(0, 1).toUpperCase()}
        </div>
      )}
      <div className="min-w-0">
        <p className="truncate text-[15px] font-bold leading-tight">{brandName}</p>
        <p className="truncate text-xs text-white/50">{subtitle}</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh md:flex">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-7 border-r border-white/[0.06] bg-black/[0.12] p-5 md:flex">
        {logo}
        <nav className="flex flex-col gap-1">
          {nav.map((item) => {
            const active = isActive(pathname, item);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex h-11 items-center gap-3 rounded-xl px-3.5 text-[14px] font-semibold transition active:scale-[0.98]",
                  item.primary && "bg-brand-gradient text-on-brand mb-3 h-12 rounded-2xl shadow-[0_8px_22px_-12px_var(--brand)]",
                  !item.primary &&
                    (active
                      ? "bg-white/[0.07] text-white before:absolute before:-left-5 before:top-2.5 before:h-6 before:w-[3px] before:rounded-r-full before:bg-[var(--brand)]"
                      : "text-white/55 hover:bg-white/[0.04] hover:text-white active:bg-white/[0.06]"),
                )}
              >
                <item.icon className="h-5 w-5" />
                {item.label}
                <PendingDot />
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto space-y-2">
          <p className="truncate px-1 text-xs text-white/45">{userLabel}</p>
          <button onClick={signOut} disabled={leaving} className="flex h-11 w-full items-center gap-3 rounded-2xl px-4 text-sm font-semibold text-white/60 transition active:scale-[0.98] hover:bg-white/6 hover:text-white">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Phone header */}
        <header className="glass-strong sticky top-0 z-40 flex items-center justify-between gap-3 border-x-0 border-t-0 px-4 pb-3 safe-top md:hidden">
          {logo}
          <button onClick={signOut} disabled={leaving} aria-label="Sign out" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/8 transition active:scale-90">
            <LogOut className="h-4 w-4" />
          </button>
        </header>

        <main className="mx-auto w-full max-w-6xl 2xl:max-w-7xl min-[1900px]:max-w-[1600px] px-4 pb-32 pt-5 md:px-8 md:pb-12 md:pt-8">{children}</main>

        {/* Phone bottom tab bar */}
        <nav className="glass-strong fixed inset-x-3 bottom-3 z-40 flex items-center justify-around rounded-[26px] px-2 pt-2 safe-bottom md:hidden" aria-label="Main">
          {nav.map((item) => {
            const active = isActive(pathname, item);
            if (item.primary) {
              return (
                <Link key={item.href} href={item.href} aria-label={item.label} className="bg-brand-gradient text-on-brand -mt-7 grid h-14 w-14 place-items-center rounded-full shadow-[0_12px_30px_-8px_var(--brand)] ring-4 ring-ink-950 transition-transform active:scale-90">
                  <item.icon className="h-6 w-6" />
                </Link>
              );
            }
            return (
              <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={cn("relative flex min-h-12 min-w-16 flex-col items-center justify-center gap-1 rounded-2xl px-2 py-1 text-[11px] font-semibold transition-[color,transform] active:scale-90", active ? "text-white" : "text-white/45")}>
                <item.icon className={cn("h-5 w-5", active && "text-[var(--brand)]")} />
                {item.label}
                <PendingDot phone />
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

/** Instant feedback while the next page loads (Link status), so a tap never feels ignored. */
function PendingDot({ phone }: { phone?: boolean }) {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span
      aria-hidden
      className={cn("animate-pulse rounded-full bg-[var(--brand)]", phone ? "absolute top-0.5 h-1 w-6" : "ml-auto h-1.5 w-1.5")}
    />
  );
}

export function PageHeader({ title, subtitle, action, eyebrow }: { title: string; subtitle?: string; action?: React.ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? <p className="mb-1.5 text-xs font-semibold text-[var(--brand)]">{eyebrow}</p> : null}
        <h1 className="font-display text-[34px] leading-[1.02] md:text-[44px]">{title}</h1>
        {subtitle ? <p className="mt-2 max-w-xl text-sm text-white/55">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}
