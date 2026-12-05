import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { requireSuperAdminPage } from "@/lib/auth";

export const metadata: Metadata = { title: { default: "Super Admin", template: "%s · Super Admin" } };

export default async function SuperAdminLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSuperAdminPage();
  return (
    <div className="theme-luxury_dark app-bg min-h-dvh text-white" style={{ "--brand": "#E8C07A", "--brand-2": "#C9974A", "--accent": "#6B4F2A", "--on-brand": "#1A1408" } as React.CSSProperties}>
      <AdminShell userLabel={s.profile.full_name ?? s.email ?? "Super admin"}>{children}</AdminShell>
    </div>
  );
}
