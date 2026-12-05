import type { Metadata } from "next";
import { PageHeader } from "@/components/app-shell";
import { ProvisionForm } from "@/components/admin/provision-form";
import { requireSuperAdminPage } from "@/lib/auth";

export const metadata: Metadata = { title: "Add partner" };

export default async function NewTenantPage() {
  await requireSuperAdminPage();
  return (
    <>
      <PageHeader title="Add partner" />
      <ProvisionForm />
    </>
  );
}
