import Link from "next/link";
import { Suspense } from "react";
import { requireAdminPage } from "@/lib/auth/session";
import { listCategories, type AdminCategory } from "@/server/categories";
import { ListToolbar, PaginationControls } from "@/components/list-controls";
import { BulkSelectTable } from "@/components/bulk-select-table";
import type { Status } from "@/generated/prisma/client";

export const dynamic = "force-dynamic";

const VALID_STATUSES = new Set<Status>(["DRAFT", "ACTIVE", "ARCHIVED"]);

export default async function CategoriesPage({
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

  const { data, pagination } = await listCategories({
    page,
    limit: 20,
    q,
    status,
    publicOnly: false,
  });

  const rows = (data as AdminCategory[]).map((c) => ({
    id: c.id,
    status: c.status,
    editHref: `/categories/${encodeURIComponent(c.id)}`,
    cells: {
      name: c.name,
      slug: c.slug,
      productCount: c.productCount,
    },
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Categories</h1>
          <p className="text-sm text-slate-500">
            Search, filter, bulk update status, delete, and edit categories.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/api/admin/categories/export"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Export .js
          </Link>
          <Link
            href="/import"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Import Categories
          </Link>
        </div>
      </div>

      <Suspense fallback={null}>
        <ListToolbar placeholder="Search by category name..." />
      </Suspense>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <BulkSelectTable
          entityLabel="categories"
          bulkEndpoint="/api/admin/categories/bulk"
          columns={[
            { key: "name", label: "Name" },
            { key: "slug", label: "Slug", mono: true },
            { key: "productCount", label: "Products", align: "right" },
          ]}
          rows={rows}
          emptyMessage="No categories found matching your criteria."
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
