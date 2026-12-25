import { requireAdminPage } from "@/lib/auth/session";
import { AdminShell } from "@/components/admin-shell";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const admin = await requireAdminPage();
  return <AdminShell adminEmail={admin.email}>{children}</AdminShell>;
}
