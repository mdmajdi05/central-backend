import { notFound } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/session";
import { getBrandAdmin } from "@/server/brands";
import { BrandEditForm } from "@/components/brand-edit-form";

export const dynamic = "force-dynamic";

export default async function BrandEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdminPage();
  const { id } = await params;

  let brand;
  try {
    brand = await getBrandAdmin(id);
  } catch {
    notFound();
  }

  return <BrandEditForm initial={brand} />;
}
