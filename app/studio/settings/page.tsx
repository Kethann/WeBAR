import type { Metadata } from "next";
import { PageHeader } from "@/components/app-shell";
import { SettingsForm } from "@/components/studio/settings-form";
import { TeamCard, type TeamMember } from "@/components/studio/team-card";
import { q } from "@/lib/db";
import { requireCreatorPage } from "@/lib/auth";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { tenant, profile, userId } = await requireCreatorPage();
  const team = await q<TeamMember>(
    "select id, full_name, email, phone, role from public.profiles where tenant_id = $1 order by (role = 'creator_admin') desc, created_at",
    [tenant.id],
  );
  const loginUrl = tenant.custom_domain
    ? `https://${tenant.custom_domain}/login`
    : `${process.env.NEXT_PUBLIC_SITE_URL ?? ""}/login?studio=${tenant.slug}`;
  return (
    <>
      <PageHeader title="Studio settings" />
      <div className="mb-4">
        <TeamCard members={team} meId={userId} isOwner={profile.role === "creator_admin"} loginUrl={loginUrl} />
      </div>
      <SettingsForm
        canEdit={profile.role === "creator_admin"}
        loginUrl={loginUrl}
        studioName={tenant.name}
        initial={{
          whatsapp_number: tenant.whatsapp_number ?? "",
          instagram_handle: tenant.instagram_handle ?? "",
          whatsapp_reminder_template: tenant.whatsapp_reminder_template,
          whatsapp_webhook_url: tenant.whatsapp_webhook_url ?? "",
          hasToken: !!tenant.whatsapp_api_token,
          website_url: tenant.website_url ?? "",
        }}
      />
    </>
  );
}
