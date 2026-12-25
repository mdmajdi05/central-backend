import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requireAdminPage } from "@/lib/auth/session";
import { getProductAdmin } from "@/server/products";
import { ProductEditForm } from "@/components/product-edit-form";

export const dynamic = "force-dynamic";

export default async function ProductEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdminPage();
  const { id } = await params;

  let product;
  try {
    product = await getProductAdmin(id);
  } catch {
    notFound();
  }

  const [brands, categories] = await Promise.all([
    db.brand.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.category.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, slug: true },
    }),
  ]);

  return (
    <ProductEditForm
      initial={product}
      brands={brands}
      categories={categories}
    />
  );
}
