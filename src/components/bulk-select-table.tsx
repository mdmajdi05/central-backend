"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Trash2, Loader2 } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import type { Status } from "@/generated/prisma/client";

export interface BulkTableColumn {
  key: string;
  label: string;
  align?: "left" | "right";
  mono?: boolean;
}

export interface BulkTableRow {
  id: string;
  status: Status;
  editHref: string;
  cells: Record<string, string | number>;
}

export function BulkSelectTable({
  entityLabel,
  bulkEndpoint,
  columns,
  rows,
  emptyMessage,
}: {
  entityLabel: string;
  bulkEndpoint: string;
  columns: BulkTableColumn[];
  rows: BulkTableRow[];
  emptyMessage: string;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [targetStatus, setTargetStatus] = useState<Status>("ACTIVE");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const allIds = rows.map((r) => r.id);
  const allChecked =
    rows.length > 0 && allIds.every((id) => selected.has(id));

  const toggleAll = () => {
    if (allChecked) {
      setSelected(new Set());
    } else {
      setSelected(new Set(allIds));
    }
  };

  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const runBulkStatus = async () => {
    if (selected.size === 0) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(bulkEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "setStatus",
          ids: [...selected],
          status: targetStatus,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? "Bulk status update failed.");
        return;
      }
      setMessage(`Updated ${body.affected} ${entityLabel} to ${targetStatus}.`);
      setSelected(new Set());
      router.refresh();
    } catch {
      setError("Network error while updating status.");
    } finally {
      setBusy(false);
    }
  };

  const runBulkDelete = async () => {
    if (selected.size === 0) return;
    const confirmed = window.confirm(
      `Permanently delete ${selected.size} selected ${entityLabel}? Any linked records will be unlinked. This cannot be undone.`
    );
    if (!confirmed) return;

    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(bulkEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          ids: [...selected],
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? "Bulk delete failed.");
        return;
      }
      setMessage(`Deleted ${body.affected} ${entityLabel}.`);
      setSelected(new Set());
      router.refresh();
    } catch {
      setError("Network error while deleting.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {(selected.size > 0 || message || error) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 text-sm">
          {selected.size > 0 ? (
            <>
              <span className="font-medium text-slate-800">
                {selected.size} selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Target status"
                  value={targetStatus}
                  onChange={(e) => setTargetStatus(e.target.value as Status)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="DRAFT">DRAFT</option>
                  <option value="ARCHIVED">ARCHIVED</option>
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={runBulkStatus}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                  Change Status
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={runBulkDelete}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(new Set())}
                  className="rounded-lg px-2 py-1.5 text-xs text-slate-600 hover:text-slate-900"
                >
                  Clear
                </button>
              </div>
            </>
          ) : message ? (
            <span className="text-xs font-medium text-emerald-700">
              {message}
            </span>
          ) : (
            <span className="text-xs font-medium text-red-600">{error}</span>
          )}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="px-5 py-12 text-center text-sm text-slate-500">
          {emptyMessage}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    aria-label="Select all rows on page"
                    checked={allChecked}
                    onChange={toggleAll}
                    className="rounded border-slate-300"
                  />
                </th>
                {columns.map((col) => (
                  <th
                    key={col.key}
                    className={`px-5 py-3 ${col.align === "right" ? "text-right" : ""}`}
                  >
                    {col.label}
                  </th>
                ))}
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rows.map((row) => {
                const isSelected = selected.has(row.id);
                return (
                  <tr
                    key={row.id}
                    className={
                      isSelected ? "bg-slate-100/70" : "hover:bg-slate-50"
                    }
                  >
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select row ${row.id}`}
                        checked={isSelected}
                        onChange={() => toggleOne(row.id)}
                        className="rounded border-slate-300"
                      />
                    </td>
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`max-w-xs truncate px-5 py-3 ${
                          col.align === "right" ? "text-right" : ""
                        } ${col.mono ? "font-mono text-xs text-slate-700" : "text-slate-700"}`}
                      >
                        {row.cells[col.key] ?? "—"}
                      </td>
                    ))}
                    <td className="px-5 py-3">
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      <Link
                        href={row.editHref}
                        className="text-xs font-medium text-slate-900 underline underline-offset-2 hover:text-slate-600"
                      >
                        Edit
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
