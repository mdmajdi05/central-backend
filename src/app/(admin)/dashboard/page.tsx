import Link from "next/link";
import { db } from "@/lib/db";
import { requireAdminPage } from "@/lib/auth/session";
import { formatIST } from "@/lib/utils";
import { BackupButton } from "@/components/backup-button";
import { IstClock } from "@/components/ist-clock";
import {
  Package,
  FolderTree,
  Factory,
  KeyRound,
  ArrowRight,
} from "lucide-react";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  await requireAdminPage();

  const [
    productCount,
    activeProductCount,
    categoryCount,
    brandCount,
    activeTokenCount,
    recentImports,
  ] = await Promise.all([
    db.product.count(),
    db.product.count({ where: { status: "ACTIVE" } }),
    db.category.count(),
    db.brand.count(),
    db.apiToken.count({ where: { revokedAt: null } }),
    db.importJob.findMany({
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);

  const cards = [
    {
      label: "Products",
      value: productCount,
      sub: `${activeProductCount} active`,
      href: "/products",
      icon: Package,
    },
    {
      label: "Categories",
      value: categoryCount,
      sub: "Catalog categories",
      href: "/categories",
      icon: FolderTree,
    },
    {
      label: "Brands",
      value: brandCount,
      sub: "Manufacturers",
      href: "/brands",
      icon: Factory,
    },
    {
      label: "API Tokens",
      value: activeTokenCount,
      sub: "Active tokens",
      href: "/tokens",
      icon: KeyRound,
    },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Dashboard</h1>
          <p className="text-sm text-slate-500">
            Overview of catalog records and recent bulk imports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <IstClock initialIso={new Date().toISOString()} />
          <BackupButton />
          <Link
            href="/import"
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Bulk Import
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(({ label, value, sub, href, icon: Icon }) => (
          <Link
            key={label}
            href={href}
            className="rounded-xl border border-slate-200 bg-white p-5 transition hover:border-slate-300 hover:shadow-sm"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-500">{label}</span>
              <Icon className="h-4 w-4 text-slate-400" />
            </div>
            <p className="mt-2 text-3xl font-semibold text-slate-900">
              {value.toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-slate-500">{sub}</p>
          </Link>
        ))}
      </div>

      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Recent Imports
          </h2>
        </div>

        {recentImports.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500">
            No imports yet. Go to{" "}
            <Link
              href="/import"
              className="font-medium text-slate-900 underline"
            >
              Bulk Import
            </Link>{" "}
            to upload Brands, Categories, or Products.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Date &amp; Time (IST)</th>
                  <th className="px-5 py-3">Entity</th>
                  <th className="px-5 py-3">File</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Inserted</th>
                  <th className="px-5 py-3 text-right">Updated</th>
                  <th className="px-5 py-3 text-right">Skipped</th>
                  <th className="px-5 py-3 text-right">Rejected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {recentImports.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-5 py-3 text-xs text-slate-600">
                      {formatIST(job.createdAt)}
                    </td>
                    <td className="px-5 py-3 font-medium text-slate-900">
                      {job.entity}
                    </td>
                    <td className="max-w-xs truncate px-5 py-3 font-mono text-xs text-slate-600">
                      {job.fileName}
                    </td>
                    <td className="px-5 py-3 text-xs font-medium text-slate-700">
                      {job.status}
                    </td>
                    <td className="px-5 py-3 text-right text-emerald-700">
                      {job.inserted || job.created}
                    </td>
                    <td className="px-5 py-3 text-right text-blue-700">
                      {job.updated}
                    </td>
                    <td className="px-5 py-3 text-right text-slate-600">
                      {job.skipped}
                    </td>
                    <td className="px-5 py-3 text-right text-red-600">
                      {job.rejected || job.failed}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
