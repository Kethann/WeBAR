import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Customizer } from "@/components/admin/customizer";
import { ButtonLink } from "@/components/ui/button";
import { requireSuperAdminPage } from "@/lib/auth";
import { normaliseBranding } from "@/lib/branding";
import { one } from "@/lib/db";
import type { Tenant } from "@/lib/types";

export const metadata: Metadata = { title: "Customize" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CustomizePage({ params }: { params: Promise<{ id: string }> }) {
  await requireSuperAdminPage();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const tenant = await one<Tenant>("select * from public.tenants where id = $1", [id]);
  if (!tenant) notFound();
  const branding = normaliseBranding({ ...tenant.branding_config, logo_url: tenant.branding_config?.logo_url ?? tenant.logo_url }, tenant.name);
  return (
    <>
      <ButtonLink href={`/super-admin/tenants/${tenant.id}`} variant="ghost" size="sm" className="-ml-3 mb-2">
        <ArrowLeft className="h-4 w-4" /> {tenant.name}
      </ButtonLink>
      <Customizer
        tenantId={tenant.id}
        tenantName={tenant.name}
        initial={{ branding, custom_domain: tenant.custom_domain ?? "", website_url: tenant.website_url ?? "", feature_flags: tenant.feature_flags }}
      />
    </>
  );
}
