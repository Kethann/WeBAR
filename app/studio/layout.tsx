import { StudioShell } from "@/components/studio/studio-shell";
import { requireCreatorPage } from "@/lib/auth";
import { brandStyle, normaliseBranding, themeClass } from "@/lib/branding";

export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  const { tenant, profile, email } = await requireCreatorPage();
  const b = normaliseBranding(tenant.branding_config, tenant.name);
  return (
    <div className={themeClass(b.theme_preset)} style={brandStyle(b)}>
      <div className="app-bg min-h-dvh text-white">
        <StudioShell
          brandName={b.portal_title}
          logoUrl={b.logo_url ?? tenant.logo_url}
          subtitle={tenant.name}
          userLabel={`${profile.full_name ?? email ?? ""} · ${profile.role === "creator_admin" ? "Owner" : "Editor"}`}
        >
          {children}
        </StudioShell>
      </div>
    </div>
  );
}
