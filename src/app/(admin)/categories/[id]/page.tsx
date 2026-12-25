import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requireAdminPage } from "@/lib/auth/session";
import { getCategoryAdmin } from "@/server/categories";
import { CategoryEditForm } from "@/components/category-edit-form";

export const dynamic = "force-dynamic";

export default async function CategoryEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdminPage();
  const { id } = await params;

  let category;
  try {
    category = await getCategoryAdmin(id);
  } catch {
    notFound();
  }

  const brands = await db.brand.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  return <CategoryEditForm initial={category} brands={brands} />;
}
