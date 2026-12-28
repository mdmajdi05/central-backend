import Link from "next/link";
import { Suspense } from "react";
import { requireAdminPage } from "@/lib/auth/session";
import { listProducts, type AdminProduct } from "@/server/products";
import { ListToolbar, PaginationControls } from "@/components/list-controls";
import { BulkSelectTable } from "@/components/bulk-select-table";
import type { Status } from "@/generated/prisma/client";

export const dynamic = "force-dynamic";

const VALID_STATUSES = new Set<Status>(["DRAFT", "ACTIVE", "ARCHIVED"]);

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdminPage();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  const q = typeof sp.q === "string" ? sp.q : undefined;
  const statusRaw =
    typeof sp.status === "string" ? sp.status.toUpperCase() : "";
  const status = VALID_STATUSES.has(statusRaw as Status)
    ? (statusRaw as Status)
    : undefined;

  const { data, pagination } = await listProducts({
    page,
    limit: 20,
    q,
    status,
    publicOnly: false,
  });

  const rows = (data as AdminProduct[]).map((p) => ({
    id: p.id,
    status: p.status,
    editHref: `/products/${encodeURIComponent(p.id)}`,
    cells: {
      partNumber: p.partNumber,
      shortDescription: p.shortDescription,
      manufacturer: p.manufacturer ?? "—",
      categories:
        p.categories
          .filter((c) => c.status === "ACTIVE")
          .map((c) => c.slug)
          .join(", ") || "—",
    },
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Products</h1>
          <p className="text-sm text-slate-500">
            Search, filter, bulk update status, delete, and edit catalog
            products.
          </p>
        </div>
        <Link
          href="/import"
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          Import Products
        </Link>
      </div>

      <Suspense fallback={null}>
        <ListToolbar placeholder="Search by part number, NSN, or description..." />
      </Suspense>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <BulkSelectTable
          entityLabel="products"
          bulkEndpoint="/api/admin/products/bulk"
          columns={[
            { key: "partNumber", label: "Part Number", mono: true },
            { key: "shortDescription", label: "Description" },
            { key: "manufacturer", label: "Brand" },
            { key: "categories", label: "Categories", mono: true },
          ]}
          rows={rows}
          emptyMessage="No products found matching your criteria."
        />

        <Suspense fallback={null}>
          <PaginationControls
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
          />
        </Suspense>
      </div>
    </div>
  );
}
