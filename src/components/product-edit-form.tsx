"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, ArrowLeft, AlertTriangle, RefreshCw } from "lucide-react";
import type { AdminProduct } from "@/server/products";
import type { Status } from "@/generated/prisma/client";

function orderedCategoryIds(
  categories: Array<{ id: string; isPrimary: boolean; sortOrder: number }>
): string[] {
  return [...categories]
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return a.sortOrder - b.sortOrder;
    })
    .map((c) => c.id);
}

function sameOrderedIds(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function ProductEditForm({
  initial,
  brands,
  categories,
}: {
  initial: AdminProduct;
  brands: Array<{ id: string; name: string }>;
  categories: Array<{ id: string; name: string; slug: string }>;
}) {
  const router = useRouter();
  const [record, setRecord] = useState(initial);
  const [partNumber, setPartNumber] = useState(initial.partNumber);
  const [slug, setSlug] = useState(initial.slug);
  const [shortDescription, setShortDescription] = useState(
    initial.shortDescription
  );
  const [displayTitle, setDisplayTitle] = useState(initial.displayTitle ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [nsn, setNsn] = useState(initial.nsn ?? "");
  const [cage, setCage] = useState(initial.cage ?? "");
  const [fsg, setFsg] = useState(initial.fsg ?? "");
  const [fsc, setFsc] = useState(initial.fsc ?? "");
  const [type, setType] = useState(initial.type ?? "");
  const [typeSlug, setTypeSlug] = useState(initial.typeSlug ?? "");
  const [condition, setCondition] = useState(initial.condition ?? "");
  const [stockStatus, setStockStatus] = useState(initial.stockStatus ?? "");
  const [quantityAvailable, setQuantityAvailable] = useState(
    initial.quantityAvailable !== null ? String(initial.quantityAvailable) : ""
  );
  const [imageUrl, setImageUrl] = useState(initial.imageUrl ?? "");
  const [crossReferences, setCrossReferences] = useState(
    initial.crossReferences.join("\n")
  );
  const [tags, setTags] = useState(initial.tags.join(", "));
  const [specifications, setSpecifications] = useState(
    initial.specifications
      ? JSON.stringify(initial.specifications, null, 2)
      : ""
  );
  const [brandId, setBrandId] = useState(initial.brandId ?? "");
  const [categoryIds, setCategoryIds] = useState<string[]>(
    orderedCategoryIds(initial.categories)
  );
  const [status, setStatus] = useState<Status>(initial.status);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const isDirty =
    partNumber !== record.partNumber ||
    slug !== record.slug ||
    shortDescription !== record.shortDescription ||
    displayTitle !== (record.displayTitle ?? "") ||
    description !== (record.description ?? "") ||
    nsn !== (record.nsn ?? "") ||
    cage !== (record.cage ?? "") ||
    fsg !== (record.fsg ?? "") ||
    fsc !== (record.fsc ?? "") ||
    type !== (record.type ?? "") ||
    typeSlug !== (record.typeSlug ?? "") ||
    condition !== (record.condition ?? "") ||
    stockStatus !== (record.stockStatus ?? "") ||
    quantityAvailable !==
      (record.quantityAvailable !== null
        ? String(record.quantityAvailable)
        : "") ||
    imageUrl !== (record.imageUrl ?? "") ||
    crossReferences !== record.crossReferences.join("\n") ||
    tags !== record.tags.join(", ") ||
    specifications !==
      (record.specifications
        ? JSON.stringify(record.specifications, null, 2)
        : "") ||
    brandId !== (record.brandId ?? "") ||
    !sameOrderedIds(categoryIds, orderedCategoryIds(record.categories)) ||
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

    let parsedSpecs: Record<string, string | string[]> | null = null;
    if (specifications.trim() !== "") {
      try {
        parsedSpecs = JSON.parse(specifications);
      } catch {
        setFieldErrors({ specifications: "Must be valid JSON object" });
        setError("Invalid specifications JSON.");
        setSaving(false);
        return;
      }
    }

    try {
      const res = await fetch(
        `/api/admin/products/${encodeURIComponent(record.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: record.version,
            partNumber: partNumber.trim().toUpperCase(),
            slug: slug.trim().toLowerCase(),
            shortDescription: shortDescription.trim(),
            displayTitle: displayTitle.trim() || null,
            description: description.trim() || null,
            nsn: nsn.trim() || null,
            cage: cage.trim() || null,
            fsg: fsg.trim() || null,
            fsc: fsc.trim() || null,
            type: type.trim() || null,
            typeSlug: typeSlug.trim().toLowerCase() || null,
            condition: condition.trim() || null,
            stockStatus: stockStatus.trim() || null,
            quantityAvailable:
              quantityAvailable.trim() === ""
                ? null
                : Number(quantityAvailable),
            imageUrl: imageUrl.trim() || null,
            crossReferences: crossReferences
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
            tags: tags
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            specifications: parsedSpecs,
            brandId: brandId || null,
            categoryIds,
            status,
          }),
        }
      );

      const body = await res.json().catch(() => null);
      if (res.status === 409) {
        setConflict(true);
        setError(
          body?.error?.message ??
            "This product was modified elsewhere. Reload to get the latest version."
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

      const updated = body.data as AdminProduct;
      setRecord(updated);
      setPartNumber(updated.partNumber);
      setSlug(updated.slug);
      setShortDescription(updated.shortDescription);
      setDisplayTitle(updated.displayTitle ?? "");
      setDescription(updated.description ?? "");
      setNsn(updated.nsn ?? "");
      setCage(updated.cage ?? "");
      setFsg(updated.fsg ?? "");
      setFsc(updated.fsc ?? "");
      setType(updated.type ?? "");
      setTypeSlug(updated.typeSlug ?? "");
      setCondition(updated.condition ?? "");
      setStockStatus(updated.stockStatus ?? "");
      setQuantityAvailable(
        updated.quantityAvailable !== null
          ? String(updated.quantityAvailable)
          : ""
      );
      setImageUrl(updated.imageUrl ?? "");
      setCrossReferences(updated.crossReferences.join("\n"));
      setTags(updated.tags.join(", "));
      setSpecifications(
        updated.specifications
          ? JSON.stringify(updated.specifications, null, 2)
          : ""
      );
      setBrandId(updated.brandId ?? "");
      setCategoryIds(orderedCategoryIds(updated.categories));
      setStatus(updated.status);
      setSavedMsg("Product saved successfully.");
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
          href="/products"
          className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Products
        </Link>
        <h1 className="font-mono text-2xl font-semibold text-slate-900">
          {record.partNumber}
        </h1>
        <p className="font-mono text-xs text-slate-500">
          ID: {record.id} · Version {record.version}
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
        className="space-y-6 rounded-xl border border-slate-200 bg-white p-6"
      >
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="partNumber" className="mb-1 block text-sm font-medium text-slate-700">
              Part Number
            </label>
            <input
              id="partNumber"
              value={partNumber}
              onChange={(e) => setPartNumber(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            />
            {fieldErrors.partNumber && (
              <p className="mt-1 text-xs text-red-600">{fieldErrors.partNumber}</p>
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

          <div className="sm:col-span-2">
            <label htmlFor="shortDescription" className="mb-1 block text-sm font-medium text-slate-700">
              Short Description
            </label>
            <input
              id="shortDescription"
              value={shortDescription}
              onChange={(e) => setShortDescription(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            {fieldErrors.shortDescription && (
              <p className="mt-1 text-xs text-red-600">{fieldErrors.shortDescription}</p>
            )}
          </div>

          <div>
            <label htmlFor="displayTitle" className="mb-1 block text-sm font-medium text-slate-700">
              Display Title
            </label>
            <input
              id="displayTitle"
              value={displayTitle}
              onChange={(e) => setDisplayTitle(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="brandId" className="mb-1 block text-sm font-medium text-slate-700">
              Brand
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

          <fieldset className="sm:col-span-2 lg:col-span-3">
            <legend className="mb-1 block text-sm font-medium text-slate-700">
              Categories (first selected is primary)
            </legend>
            <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto rounded-lg border border-slate-300 p-3 sm:grid-cols-2 lg:grid-cols-3">
              {categories.length === 0 && (
                <p className="text-xs text-slate-500">No categories available.</p>
              )}
              {categories.map((c) => {
                const checked = categoryIds.includes(c.id);
                return (
                  <div
                    key={c.id}
                    className="flex items-center gap-2 rounded-md px-1 py-0.5 text-sm"
                  >
                    <input
                      id={`category-${c.id}`}
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setCategoryIds((prev) =>
                            prev.includes(c.id) ? prev : [...prev, c.id]
                          );
                        } else {
                          setCategoryIds((prev) =>
                            prev.filter((id) => id !== c.id)
                          );
                        }
                      }}
                      className="rounded border-slate-300"
                    />
                    <label
                      htmlFor={`category-${c.id}`}
                      className="min-w-0 flex-1 truncate text-slate-700"
                      title={`${c.name} (${c.slug})`}
                    >
                      {c.name}{" "}
                      <span className="font-mono text-xs text-slate-400">
                        ({c.slug})
                      </span>
                    </label>
                    {checked && (
                      <label className="inline-flex shrink-0 items-center gap-1 text-xs text-slate-500">
                        <input
                          type="radio"
                          name="primaryCategory"
                          checked={categoryIds[0] === c.id}
                          onChange={() =>
                            setCategoryIds((prev) => [
                              c.id,
                              ...prev.filter((id) => id !== c.id),
                            ])
                          }
                        />
                        Primary
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
            {fieldErrors.categoryIds && (
              <p className="mt-1 text-xs text-red-600">
                {fieldErrors.categoryIds}
              </p>
            )}
          </fieldset>

          <div>
            <label htmlFor="nsn" className="mb-1 block text-sm font-medium text-slate-700">
              NSN
            </label>
            <input
              id="nsn"
              value={nsn}
              onChange={(e) => setNsn(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            />
          </div>

          <div>
            <label htmlFor="cage" className="mb-1 block text-sm font-medium text-slate-700">
              CAGE
            </label>
            <input
              id="cage"
              value={cage}
              onChange={(e) => setCage(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            />
          </div>

          <div>
            <label htmlFor="fsg" className="mb-1 block text-sm font-medium text-slate-700">
              FSG
            </label>
            <input
              id="fsg"
              value={fsg}
              onChange={(e) => setFsg(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            />
          </div>

          <div>
            <label htmlFor="fsc" className="mb-1 block text-sm font-medium text-slate-700">
              FSC
            </label>
            <input
              id="fsc"
              value={fsc}
              onChange={(e) => setFsc(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            />
          </div>

          <div>
            <label htmlFor="type" className="mb-1 block text-sm font-medium text-slate-700">
              Type
            </label>
            <input
              id="type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="typeSlug" className="mb-1 block text-sm font-medium text-slate-700">
              Type Slug
            </label>
            <input
              id="typeSlug"
              value={typeSlug}
              onChange={(e) => setTypeSlug(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            />
          </div>

          <div>
            <label htmlFor="condition" className="mb-1 block text-sm font-medium text-slate-700">
              Condition
            </label>
            <input
              id="condition"
              value={condition}
              onChange={(e) => setCondition(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="stockStatus" className="mb-1 block text-sm font-medium text-slate-700">
              Stock Status
            </label>
            <input
              id="stockStatus"
              value={stockStatus}
              onChange={(e) => setStockStatus(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="quantityAvailable" className="mb-1 block text-sm font-medium text-slate-700">
              Quantity Available
            </label>
            <input
              id="quantityAvailable"
              type="number"
              min={0}
              value={quantityAvailable}
              onChange={(e) => setQuantityAvailable(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            {fieldErrors.quantityAvailable && (
              <p className="mt-1 text-xs text-red-600">
                {fieldErrors.quantityAvailable}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="imageUrl" className="mb-1 block text-sm font-medium text-slate-700">
              Image URL / Path
            </label>
            <input
              id="imageUrl"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label htmlFor="description" className="mb-1 block text-sm font-medium text-slate-700">
            Description
          </label>
          <textarea
            id="description"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="crossReferences" className="mb-1 block text-sm font-medium text-slate-700">
              Cross References (one per line)
            </label>
            <textarea
              id="crossReferences"
              rows={4}
              value={crossReferences}
              onChange={(e) => setCrossReferences(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            />
          </div>

          <div>
            <label htmlFor="tags" className="mb-1 block text-sm font-medium text-slate-700">
              Tags (comma-separated)
            </label>
            <textarea
              id="tags"
              rows={4}
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label htmlFor="specifications" className="mb-1 block text-sm font-medium text-slate-700">
            Specifications (JSON object)
          </label>
          <textarea
            id="specifications"
            rows={5}
            value={specifications}
            onChange={(e) => setSpecifications(e.target.value)}
            placeholder='{"Material": "Nickel Superalloy"}'
            className="block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
          />
          {fieldErrors.specifications && (
            <p className="mt-1 text-xs text-red-600">
              {fieldErrors.specifications}
            </p>
          )}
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
