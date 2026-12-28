import Link from "next/link";
import { Suspense } from "react";
import { requireAdminPage } from "@/lib/auth/session";
import { listBrands, type AdminBrand } from "@/server/brands";
import { ListToolbar, PaginationControls } from "@/components/list-controls";
import { BulkSelectTable } from "@/components/bulk-select-table";
import type { Status } from "@/generated/prisma/client";

export const dynamic = "force-dynamic";

const VALID_STATUSES = new Set<Status>(["DRAFT", "ACTIVE", "ARCHIVED"]);

export default async function BrandsPage({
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

  const { data, pagination } = await listBrands({
    page,
    limit: 20,
    q,
    status,
    publicOnly: false,
  });

  const rows = (data as AdminBrand[]).map((b) => ({
    id: b.id,
    status: b.status,
    editHref: `/brands/${encodeURIComponent(b.id)}`,
    cells: {
      name: b.name,
      slug: b.slug,
      productCount: b.productCount,
    },
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Brands</h1>
          <p className="text-sm text-slate-500">
            Manufacturers linked to products and categories.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/api/admin/brands/export"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Export .js
          </Link>
          <Link
            href="/import"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Import Brands
          </Link>
        </div>
      </div>

      <Suspense fallback={null}>
        <ListToolbar placeholder="Search by brand name..." />
      </Suspense>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <BulkSelectTable
          entityLabel="brands"
          bulkEndpoint="/api/admin/brands/bulk"
          columns={[
            { key: "name", label: "Name" },
            { key: "slug", label: "Slug", mono: true },
            { key: "productCount", label: "Active Products", align: "right" },
          ]}
          rows={rows}
          emptyMessage="No brands found matching your criteria."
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
