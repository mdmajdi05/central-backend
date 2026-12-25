"use client";

import { useEffect, useState } from "react";
import { DatabaseBackup, Download, HardDrive, Loader2, X, CheckCircle2 } from "lucide-react";
import { formatBytes, formatIST } from "@/lib/utils";

interface InternalInfo {
  exists: boolean;
  fileName?: string;
  sizeBytes?: number;
  createdAt?: string;
}

export function BackupButton() {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<"download" | "internal">("download");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [latest, setLatest] = useState<InternalInfo | null>(null);

  useEffect(() => {
    if (!open) return;
    fetch("/api/admin/backup")
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (b?.data) setLatest(b.data as InternalInfo);
      })
      .catch(() => {});
  }, [open]);

  const runBackup = async () => {
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/admin/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error?.message ?? "Backup failed.");
        return;
      }

      if (target === "internal") {
        const body = await res.json();
        const info = body.data as InternalInfo;
        setLatest(info);
        setSuccess(
          `Saved internally as ${info.fileName} (${formatBytes(info.sizeBytes ?? 0)}). Any previous internal backup was deleted.`
        );
      } else {
        const disposition = res.headers.get("content-disposition") ?? "";
        const match = disposition.match(/filename="([^"]+)"/);
        const fileName = match?.[1] ?? "catalog-backup.sql";
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        setSuccess(`Downloaded ${fileName}.`);
      }
    } catch {
      setError("Network error while creating backup.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setSuccess(null);
          setOpen(true);
        }}
        className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
      >
        <DatabaseBackup className="h-4 w-4" />
        Backup (.sql)
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="backup-dialog-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="backup-dialog-title"
                  className="text-base font-semibold text-slate-900"
                >
                  Create SQL Backup
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Choose where to store the full catalog backup up to today.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-3">
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
                <input
                  type="radio"
                  name="backup-target"
                  value="download"
                  checked={target === "download"}
                  onChange={() => setTarget("download")}
                  className="mt-1"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-1.5 text-sm font-medium text-slate-900">
                    <Download className="h-4 w-4 text-slate-500" />
                    Download externally (default)
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Download the <code>.sql</code> file directly to your device.
                  </p>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
                <input
                  type="radio"
                  name="backup-target"
                  value="internal"
                  checked={target === "internal"}
                  onChange={() => setTarget("internal")}
                  className="mt-1"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-1.5 text-sm font-medium text-slate-900">
                    <HardDrive className="h-4 w-4 text-slate-500" />
                    Store internally on server
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Saves in the application backup folder and deletes any
                    previous backup file.
                  </p>
                </div>
              </label>

              {latest?.exists && (
                <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  Current internal backup:{" "}
                  <span className="font-mono text-slate-800">
                    {latest.fileName}
                  </span>{" "}
                  ({formatBytes(latest.sizeBytes ?? 0)}) ·{" "}
                  {formatIST(latest.createdAt)}
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}

              {success && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{success}</span>
                </div>
              )}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                onClick={runBackup}
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {loading
                  ? "Creating Backup..."
                  : target === "download"
                    ? "Download .sql"
                    : "Save on Server"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
