"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as tus from "tus-js-client";
import {
  Upload,
  Download,
  Loader2,
  Pause,
  Play,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  XCircle,
} from "lucide-react";
import { formatBytes, formatIST } from "@/lib/utils";
import type { SerializedImportJob } from "@/server/import-jobs";

type EntityChoice = "BRAND" | "CATEGORY" | "PRODUCT";

const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB chunks

function detectFormat(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".ndjson") || lower.endsWith(".jsonl")) return "ndjson";
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".json")) return "json";
  return null;
}

function entityToSlug(entity: EntityChoice): string {
  return entity === "BRAND"
    ? "brands"
    : entity === "CATEGORY"
      ? "categories"
      : "products";
}

function computeFileSha256InWorker(
  file: File,
  onProgress: (pct: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/sha256-worker.js");
    worker.onmessage = (e) => {
      const msg = e.data as {
        type: string;
        loaded?: number;
        total?: number;
        sha256?: string;
        message?: string;
      };
      if (msg.type === "progress" && msg.total) {
        onProgress(Math.round(((msg.loaded ?? 0) / msg.total) * 100));
      } else if (msg.type === "done" && msg.sha256) {
        worker.terminate();
        resolve(msg.sha256);
      } else if (msg.type === "error") {
        worker.terminate();
        reject(new Error(msg.message ?? "SHA-256 worker failed"));
      }
    };
    worker.onerror = (err) => {
      worker.terminate();
      reject(new Error(err.message || "SHA-256 worker error"));
    };
    worker.postMessage({ file });
  });
}

export function ImportWorkbench() {
  const [entity, setEntity] = useState<EntityChoice>("BRAND");
  const [mode, setMode] = useState<"create" | "upsert">("create");
  const [createMissingBrands, setCreateMissingBrands] = useState(true);
  const [createMissingCategories, setCreateMissingCategories] = useState(true);
  const [file, setFile] = useState<File | null>(null);

  const [hashingPct, setHashingPct] = useState<number | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadState, setUploadState] = useState<
    "idle" | "hashing" | "uploading" | "paused" | "done"
  >("idle");
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const tusUploadRef = useRef<tus.Upload | null>(null);

  const [jobs, setJobs] = useState<SerializedImportJob[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const fetchJobs = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/imports?limit=20");
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      if (!res.ok) return;
      const body = await res.json();
      setJobs((body.data ?? []) as SerializedImportJob[]);
    } catch {
      // Ignore transient poll failures
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => {
      void fetchJobs();
    }, 0);
    const timer = setInterval(() => {
      void fetchJobs();
    }, 3000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [fetchJobs]);

  const activeJob =
    jobs.find((j) => j.id === activeJobId) ??
    jobs.find((j) =>
      ["UPLOADED", "STAGING", "REVIEW", "APPLY_QUEUED", "APPLYING"].includes(
        j.status
      )
    ) ??
    jobs[0] ??
    null;

  const startUpload = async () => {
    if (!file) return;
    const format = detectFormat(file.name);
    if (!format) {
      setError("Unsupported file. Please choose .ndjson, .csv, .json, or .xlsx.");
      return;
    }

    setError(null);
    setSessionExpired(false);
    setUploadState("hashing");
    setHashingPct(0);
    setUploadPct(0);

    let sha256: string;
    try {
      sha256 = await computeFileSha256InWorker(file, (pct) => setHashingPct(pct));
    } catch (err) {
      setUploadState("idle");
      setHashingPct(null);
      setError(err instanceof Error ? err.message : "Failed to hash file");
      return;
    }

    setHashingPct(null);
    setUploadState("uploading");

    const upload = new tus.Upload(file, {
      endpoint: "/api/admin/uploads",
      chunkSize: CHUNK_SIZE,
      retryDelays: [0, 1000, 3000, 5000, 10000],
      storeFingerprintForResuming: true,
      removeFingerprintOnSuccess: true,
      metadata: {
        filename: file.name,
        filetype: file.type || "application/octet-stream",
        entity,
        format,
        mode,
        createMissingBrands: String(
          entity !== "BRAND" && createMissingBrands
        ),
        createMissingCategories: String(
          entity === "PRODUCT" && createMissingCategories
        ),
        sha256,
      },
      onError: (err) => {
        const msg = err.message || "Upload failed";
        if (/401/.test(msg)) {
          setSessionExpired(true);
          setError("Your session expired. Log in again and click Resume.");
          setUploadState("paused");
          return;
        }
        setError(msg);
        setUploadState("paused");
      },
      onProgress: (bytesUploaded, bytesTotal) => {
        if (bytesTotal > 0) {
          setUploadPct(Math.round((bytesUploaded / bytesTotal) * 100));
        }
      },
      onSuccess: () => {
        setUploadPct(100);
        setUploadState("done");
        fetchJobs();
      },
    });

    tusUploadRef.current = upload;

    // Resume previous upload if same file was previously started
    const previousUploads = await upload.findPreviousUploads();
    if (previousUploads.length > 0 && previousUploads[0]) {
      upload.resumeFromPreviousUpload(previousUploads[0]);
    }
    upload.start();
  };

  const pauseUpload = () => {
    if (tusUploadRef.current) {
      tusUploadRef.current.abort();
      setUploadState("paused");
    }
  };

  const resumeUpload = () => {
    if (tusUploadRef.current) {
      setError(null);
      setSessionExpired(false);
      setUploadState("uploading");
      tusUploadRef.current.start();
    }
  };

  const handleConfirm = async (jobId: string) => {
    setActionBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/imports/${encodeURIComponent(jobId)}/confirm`,
        { method: "POST" }
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error?.message ?? "Failed to confirm import.");
        return;
      }
      await fetchJobs();
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancel = async (jobId: string) => {
    if (!window.confirm("Cancel this import job?")) return;
    setActionBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/imports/${encodeURIComponent(jobId)}/cancel`,
        { method: "POST" }
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error?.message ?? "Failed to cancel import.");
        return;
      }
      await fetchJobs();
    } finally {
      setActionBusy(false);
    }
  };

  const tplSlug = entityToSlug(entity);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">
          Resumable Bulk Import
        </h1>
        <p className="text-sm text-slate-500">
          Recommended order: <strong>Brands</strong> →{" "}
          <strong>Categories</strong> → <strong>Products</strong>. Supports{" "}
          <strong>NDJSON, CSV, JSON array up to 1 GB</strong> and{" "}
          <strong>XLSX up to 10 MB / 5,000 rows</strong>. Product uploads
          automatically create missing brands and categories by default.
          Uploads use 8 MB resumable chunks; closing this page does not stop
          background processing.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="import-entity"
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              Entity
            </label>
            <select
              id="import-entity"
              value={entity}
              onChange={(e) => setEntity(e.target.value as EntityChoice)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="BRAND">1. Brands</option>
              <option value="CATEGORY">2. Categories</option>
              <option value="PRODUCT">3. Products</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="import-mode"
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              Mode
            </label>
            <select
              id="import-mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as "create" | "upsert")}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="create">Create only (error on existing)</option>
              <option value="upsert">Upsert (preserve blank fields)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Templates:</span>
          {(["ndjson", "csv", "json", "xlsx"] as const).map((fmt) => (
            <a
              key={fmt}
              href={`/api/admin/import/templates/${tplSlug}?format=${fmt}`}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium uppercase text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3 w-3" />
              {fmt}
            </a>
          ))}
        </div>

        {(entity === "PRODUCT" || entity === "CATEGORY") && (
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={createMissingBrands}
                onChange={(e) => setCreateMissingBrands(e.target.checked)}
                className="rounded border-slate-300"
              />
              Automatically create missing brands referenced by{" "}
              <code className="rounded bg-slate-100 px-1 text-xs">
                manufacturer
              </code>
            </label>
            {entity === "PRODUCT" && (
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={createMissingCategories}
                  onChange={(e) =>
                    setCreateMissingCategories(e.target.checked)
                  }
                  className="rounded border-slate-300"
                />
                Automatically create missing categories referenced by{" "}
                <code className="rounded bg-slate-100 px-1 text-xs">
                  categories
                </code>{" "}
                /{" "}
                <code className="rounded bg-slate-100 px-1 text-xs">
                  categorySlug
                </code>{" "}
                /{" "}
                <code className="rounded bg-slate-100 px-1 text-xs">
                  category
                </code>
              </label>
            )}
            <p className="text-xs text-slate-500">
              Both options are enabled by default for product imports. Missing
              records are created when the import is applied.
            </p>
          </div>
        )}

        <div>
          <label
            htmlFor="import-file"
            className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-9 text-center transition hover:border-slate-400"
          >
            <Upload className="mb-2 h-6 w-6 text-slate-400" />
            <span className="text-sm font-medium text-slate-900">
              {file
                ? file.name
                : "Choose a .ndjson, .csv, .json, or .xlsx file"}
            </span>
            <span className="mt-1 text-xs text-slate-500">
              {file
                ? `${formatBytes(file.size)} selected`
                : "Re-selecting the same file after a reload resumes automatically"}
            </span>
            <input
              id="import-file"
              type="file"
              accept=".ndjson,.jsonl,.csv,.json,.xlsx"
              className="sr-only"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setError(null);
                setUploadState("idle");
                setUploadPct(null);
                setHashingPct(null);
              }}
            />
          </label>
        </div>

        {uploadState === "hashing" && hashingPct !== null && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs text-slate-600">
              <span>Computing SHA-256 checksum...</span>
              <span>{hashingPct}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full bg-slate-700 transition-all"
                style={{ width: `${hashingPct}%` }}
              />
            </div>
          </div>
        )}

        {(uploadState === "uploading" ||
          uploadState === "paused" ||
          uploadState === "done") &&
          uploadPct !== null && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-slate-600">
                <span>
                  {uploadState === "uploading"
                    ? "Uploading (8 MB resumable chunks)..."
                    : uploadState === "paused"
                      ? "Upload paused"
                      : "Upload complete — queued for background worker"}
                </span>
                <span>{uploadPct}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                <div
                  className={`h-full transition-all ${
                    uploadState === "done"
                      ? "bg-emerald-600"
                      : uploadState === "paused"
                        ? "bg-amber-500"
                        : "bg-slate-900"
                  }`}
                  style={{ width: `${uploadPct}%` }}
                />
              </div>
            </div>
          )}

        {sessionExpired && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            Session expired. Open{" "}
            <a href="/login" target="_blank" className="font-semibold underline">
              /login
            </a>{" "}
            to sign back in, then click Resume.
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3">
          {uploadState === "uploading" && (
            <button
              type="button"
              onClick={pauseUpload}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Pause className="h-4 w-4" />
              Pause
            </button>
          )}
          {uploadState === "paused" && (
            <button
              type="button"
              onClick={resumeUpload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              <Play className="h-4 w-4" />
              Resume Upload
            </button>
          )}
          {(uploadState === "idle" || uploadState === "done") && (
            <button
              type="button"
              disabled={!file}
              onClick={startUpload}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Start Resumable Upload
            </button>
          )}
        </div>
      </div>

      {activeJob && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Active Job: {activeJob.fileName}
              </h2>
              <p className="text-xs text-slate-500">
                {activeJob.entity} · {activeJob.format.toUpperCase()} ·{" "}
                {formatBytes(BigInt(activeJob.fileSize))} · {activeJob.mode} ·{" "}
                {formatIST(activeJob.createdAt)}
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-800">
              {activeJob.status}
            </span>
          </div>

          {(activeJob.brandsToCreate.length > 0 ||
            activeJob.categoriesToCreate.length > 0) && (
            <div className="space-y-1.5 rounded-lg border border-sky-200 bg-sky-50 p-4 text-xs text-sky-900">
              <div className="font-semibold">
                Records to create automatically on apply
              </div>
              {activeJob.brandsToCreate.length > 0 && (
                <div>
                  <span className="font-medium">
                    Brands ({activeJob.brandsToCreate.length}):
                  </span>{" "}
                  {activeJob.brandsToCreate.join(", ")}
                </div>
              )}
              {activeJob.categoriesToCreate.length > 0 && (
                <div>
                  <span className="font-medium">
                    Categories ({activeJob.categoriesToCreate.length}):
                  </span>{" "}
                  {activeJob.categoriesToCreate.join(", ")}
                </div>
              )}
            </div>
          )}

          {activeJob.status === "REVIEW" && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  Review complete. We strongly recommend taking a{" "}
                  <strong>SQL Backup</strong> from the Dashboard before
                  confirming apply.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => handleCancel(activeJob.id)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => handleConfirm(activeJob.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                >
                  {actionBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm &amp; Apply
                </button>
              </div>
            </div>
          )}

          {["UPLOADED", "STAGING", "APPLY_QUEUED", "APPLYING"].includes(
            activeJob.status
          ) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
              <div className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>
                  {activeJob.status === "STAGING"
                    ? `Staging checkpoint: row ${activeJob.checkpointRow.toLocaleString()}`
                    : activeJob.status === "APPLYING"
                      ? `Applying checkpoint: row ${activeJob.applyCheckpointRow.toLocaleString()} / ${activeJob.totalRows.toLocaleString()}`
                      : `Waiting for background import worker (${activeJob.status})...`}
                </span>
              </div>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => handleCancel(activeJob.id)}
                className="rounded-md border border-blue-300 bg-white px-2.5 py-1 font-medium text-blue-900 hover:bg-blue-100"
              >
                Cancel
              </button>
            </div>
          )}

          {activeJob.status === "COMPLETED" && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              Import completed cleanly.
            </div>
          )}

          {activeJob.status === "FAILED" && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
              <XCircle className="h-4 w-4 shrink-0" />
              {activeJob.lastError ?? "Import failed."}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 p-3">
              <div className="text-xs text-slate-500">
                {activeJob.status === "REVIEW" ? "To Insert" : "Inserted"}
              </div>
              <div className="text-xl font-semibold text-emerald-700">
                {activeJob.status === "REVIEW"
                  ? activeJob.toInsert
                  : activeJob.inserted}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <div className="text-xs text-slate-500">
                {activeJob.status === "REVIEW" ? "To Update" : "Updated"}
              </div>
              <div className="text-xl font-semibold text-blue-700">
                {activeJob.status === "REVIEW"
                  ? activeJob.toUpdate
                  : activeJob.updated}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <div className="text-xs text-slate-500">
                {activeJob.status === "REVIEW" ? "To Skip" : "Skipped"}
              </div>
              <div className="text-xl font-semibold text-slate-700">
                {activeJob.status === "REVIEW"
                  ? activeJob.toSkip
                  : activeJob.skipped}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <div className="text-xs text-slate-500">
                {activeJob.status === "REVIEW" ? "To Reject" : "Rejected"}
              </div>
              <div className="text-xl font-semibold text-red-600">
                {activeJob.status === "REVIEW"
                  ? activeJob.toReject
                  : activeJob.rejected}
              </div>
            </div>
          </div>

          {(activeJob.rejected > 0 || activeJob.toReject > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-600">
                Download rejected rows:
              </span>
              <a
                href={`/api/admin/imports/${encodeURIComponent(activeJob.id)}/errors?format=csv`}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3 w-3" />
                CSV
              </a>
              <a
                href={`/api/admin/imports/${encodeURIComponent(activeJob.id)}/errors?format=ndjson`}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3 w-3" />
                NDJSON
              </a>
            </div>
          )}

          {activeJob.sampleErrors.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-red-200">
              <div className="bg-red-50 px-4 py-2 text-xs font-semibold text-red-800">
                Sample Rejected Rows
              </div>
              <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto text-xs">
                {activeJob.sampleErrors.map((e, i) => (
                  <li key={i} className="px-4 py-2 text-red-700">
                    <span className="font-mono font-semibold">Row {e.row}:</span>{" "}
                    {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {jobs.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3 text-sm font-semibold text-slate-900">
            Import Jobs History
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Created (IST)</th>
                  <th className="px-4 py-2.5">Entity</th>
                  <th className="px-4 py-2.5">File</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Rows</th>
                  <th className="px-4 py-2.5 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((j) => (
                  <tr key={j.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                      {formatIST(j.createdAt)}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      {j.entity}
                    </td>
                    <td className="max-w-xs truncate px-4 py-2.5 font-mono text-slate-600">
                      {j.fileName}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">
                      {j.status}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-600">
                      {j.totalRows.toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setActiveJobId(j.id)}
                        className="font-medium text-slate-900 underline"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
