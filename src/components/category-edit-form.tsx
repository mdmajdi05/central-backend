"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, ArrowLeft, AlertTriangle, RefreshCw } from "lucide-react";
import type { AdminCategory } from "@/server/categories";
import type { Status } from "@/generated/prisma/client";

export function CategoryEditForm({
  initial,
  brands,
}: {
  initial: AdminCategory;
  brands: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [record, setRecord] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [slug, setSlug] = useState(initial.slug);
  const [description, setDescription] = useState(initial.description ?? "");
  const [longDescription, setLongDescription] = useState(
    initial.longDescription ?? ""
  );
  const [icon, setIcon] = useState(initial.icon ?? "");
  const [image, setImage] = useState(initial.image ?? "");
  const [features, setFeatures] = useState(initial.features.join("\n"));
  const [clients, setClients] = useState(initial.clients.join("\n"));
  const [brandId, setBrandId] = useState(initial.brandId ?? "");
  const [industries, setIndustries] = useState(initial.industries.join(", "));
  const [partCount, setPartCount] = useState(
    initial.partCount !== null ? String(initial.partCount) : ""
  );
  const [sortOrder, setSortOrder] = useState(String(initial.sortOrder));
  const [status, setStatus] = useState<Status>(initial.status);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const isDirty =
    name !== record.name ||
    slug !== record.slug ||
    description !== (record.description ?? "") ||
    longDescription !== (record.longDescription ?? "") ||
    icon !== (record.icon ?? "") ||
    image !== (record.image ?? "") ||
    features !== record.features.join("\n") ||
    clients !== record.clients.join("\n") ||
    brandId !== (record.brandId ?? "") ||
    industries !== record.industries.join(", ") ||
    partCount !== (record.partCount !== null ? String(record.partCount) : "") ||
    sortOrder !== String(record.sortOrder) ||
    status !== record.status;

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setConflict(false);
    setFieldErrors({});
    setSavedMsg(null);

    try {
      const payload = {
        version: record.version,
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        description: description.trim() || null,
        longDescription: longDescription.trim() || null,
        icon: icon.trim() || null,
        image: image.trim() || null,
        features: features
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        clients: clients
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        brandId: brandId || null,
        industries: industries
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        partCount: partCount.trim() === "" ? null : Number(partCount),
        sortOrder: sortOrder.trim() === "" ? 0 : Number(sortOrder),
        status,
      };

      const res = await fetch(
        `/api/admin/categories/${encodeURIComponent(record.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );

      const body = await res.json().catch(() => null);
      if (res.status === 409) {
        setConflict(true);
        setError(
          body?.error?.message ??
            "This category was modified elsewhere. Reload to get the latest version."
        );
        return;
      }
      if (!res.ok) {
        if (Array.isArray(body?.error?.details)) {
          const map: Record<string, string> = {};
          for (const d of body.error.details) map[d.field] = d.message;
          setFieldErrors(map);
        }
        setError(body?.error?.message ?? "Failed to save changes.");
        return;
      }

      const updated = body.data as AdminCategory;
      setRecord(updated);
      setName(updated.name);
      setSlug(updated.slug);
      setDescription(updated.description ?? "");
      setLongDescription(updated.longDescription ?? "");
      setIcon(updated.icon ?? "");
      setImage(updated.image ?? "");
      setFeatures(updated.features.join("\n"));
      setClients(updated.clients.join("\n"));
      setBrandId(updated.brandId ?? "");
      setIndustries(updated.industries.join(", "));
      setPartCount(updated.partCount !== null ? String(updated.partCount) : "");
      setSortOrder(String(updated.sortOrder));
      setStatus(updated.status);
      setSavedMsg("Category saved successfully.");
      router.refresh();
    } catch {
      setError("Network error while saving.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/categories"
          className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Categories
        </Link>
        <h1 className="text-2xl font-semibold text-slate-900">{record.name}</h1>
        <p className="font-mono text-xs text-slate-500">
          ID: {record.id} · Version {record.version} · Active Products:{" "}
          {record.productCount}
        </p>
      </div>

      {conflict && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 rounded-md bg-amber-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reload
          </button>
        </div>
      )}

      {error && !conflict && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {savedMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
          {savedMsg}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="space-y-5 rounded-xl border border-slate-200 bg-white p-6"
      >
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="name" className="mb-1 block text-sm font-medium text-slate-700">
              Name
            </label>
            <input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            {fieldErrors.name && (
              <p className="mt-1 text-xs text-red-600">{fieldErrors.name}</p>
            )}
          </div>

          <div>
            <label htmlFor="slug" className="mb-1 block text-sm font-medium text-slate-700">
              Slug
            </label>
            <input
              id="slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            />
            {fieldErrors.slug && (
              <p className="mt-1 text-xs text-red-600">{fieldErrors.slug}</p>
            )}
          </div>

          <div>
            <label htmlFor="status" className="mb-1 block text-sm font-medium text-slate-700">
              Status
            </label>
            <select
              id="status"
              value={status}
              onChange={(e) => setStatus(e.target.value as Status)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="ACTIVE">ACTIVE</option>
              <option value="DRAFT">DRAFT</option>
              <option value="ARCHIVED">ARCHIVED</option>
            </select>
          </div>

          <div>
            <label htmlFor="brandId" className="mb-1 block text-sm font-medium text-slate-700">
              Brand / Manufacturer
            </label>
            <select
              id="brandId"
              value={brandId}
              onChange={(e) => setBrandId(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">None</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="icon" className="mb-1 block text-sm font-medium text-slate-700">
              Icon
            </label>
            <input
              id="icon"
              value={icon}
              onChange={(e) => setIcon(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="image" className="mb-1 block text-sm font-medium text-slate-700">
              Image URL / Path
            </label>
            <input
              id="image"
              value={image}
              onChange={(e) => setImage(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            {fieldErrors.image && (
              <p className="mt-1 text-xs text-red-600">{fieldErrors.image}</p>
            )}
          </div>

          <div>
            <label htmlFor="partCount" className="mb-1 block text-sm font-medium text-slate-700">
              Part Count (marketing)
            </label>
            <input
              id="partCount"
              type="number"
              min={0}
              value={partCount}
              onChange={(e) => setPartCount(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="sortOrder" className="mb-1 block text-sm font-medium text-slate-700">
              Sort Order
            </label>
            <input
              id="sortOrder"
              type="number"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label htmlFor="industries" className="mb-1 block text-sm font-medium text-slate-700">
            Industries (comma-separated slugs or IDs)
          </label>
          <input
            id="industries"
            value={industries}
            onChange={(e) => setIndustries(e.target.value)}
            placeholder="power-generation, aerospace"
            className="block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
          />
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="description" className="mb-1 block text-sm font-medium text-slate-700">
              Description
            </label>
            <textarea
              id="description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="longDescription" className="mb-1 block text-sm font-medium text-slate-700">
              Long Description
            </label>
            <textarea
              id="longDescription"
              rows={3}
              value={longDescription}
              onChange={(e) => setLongDescription(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="features" className="mb-1 block text-sm font-medium text-slate-700">
              Features (one per line)
            </label>
            <textarea
              id="features"
              rows={4}
              value={features}
              onChange={(e) => setFeatures(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="clients" className="mb-1 block text-sm font-medium text-slate-700">
              Clients (one per line)
            </label>
            <textarea
              id="clients"
              rows={4}
              value={clients}
              onChange={(e) => setClients(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {record.extra && Object.keys(record.extra).length > 0 && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Preserved Extra Fields (read-only)
            </h2>
            <pre className="overflow-x-auto font-mono text-xs text-slate-700">
              {JSON.stringify(record.extra, null, 2)}
            </pre>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
          {isDirty && (
            <span className="mr-auto text-xs text-amber-700">Unsaved changes</span>
          )}
          <button
            type="submit"
            disabled={saving || !isDirty}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save Changes
          </button>
        </div>
      </form>
    </div>
  );
}
