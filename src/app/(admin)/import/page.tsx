import { requireAdminPage } from "@/lib/auth/session";
import { ImportWorkbench } from "@/components/import-workbench";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  await requireAdminPage();
  return <ImportWorkbench />;
}
