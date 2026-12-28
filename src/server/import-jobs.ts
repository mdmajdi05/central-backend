import type { ImportJob } from "@/generated/prisma/client";
import { parseCreationMeta } from "@/server/import-meta";

export interface SerializedImportJob {
  id: string;
  uploadId: string | null;
  entity: string;
  fileName: string;
  format: string;
  fileSize: string;
  sha256Expected: string | null;
  sha256Actual: string | null;
  mode: string;
  createMissingBrands: boolean;
  createMissingCategories: boolean;
  status: string;
  totalRows: number;
  checkpointRow: number;
  applyCheckpointRow: number;
  attempts: number;
  lastError: string | null;
  toInsert: number;
  toUpdate: number;
  toSkip: number;
  toReject: number;
  inserted: number;
  updated: number;
  skipped: number;
  rejected: number;
  created: number;
  failed: number;
  sampleErrors: Array<{ row: number; message: string }>;
  warnings: Array<{ row: number; field?: string; message: string }>;
  brandsToCreate: string[];
  categoriesToCreate: string[];
  cancelRequested: boolean;
  startedAt: string | null;
  completedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function serializeImportJob(job: ImportJob): SerializedImportJob {
  const creation = parseCreationMeta(
    job.brandsToCreate,
    job.createMissingBrands
  );
  return {
    id: job.id,
    uploadId: job.uploadId,
    entity: job.entity,
    fileName: job.fileName,
    format: job.format,
    fileSize: job.fileSize.toString(),
    sha256Expected: job.sha256Expected,
    sha256Actual: job.sha256Actual,
    mode: job.mode,
    createMissingBrands: creation.createMissingBrands,
    createMissingCategories: creation.createMissingCategories,
    status: job.status,
    totalRows: job.totalRows,
    checkpointRow: job.checkpointRow,
    applyCheckpointRow: job.applyCheckpointRow,
    attempts: job.attempts,
    lastError: job.lastError,
    toInsert: job.toInsert,
    toUpdate: job.toUpdate,
    toSkip: job.toSkip,
    toReject: job.toReject,
    inserted: job.inserted,
    updated: job.updated,
    skipped: job.skipped,
    rejected: job.rejected,
    created: job.created,
    failed: job.failed,
    sampleErrors: Array.isArray(job.sampleErrors)
      ? (job.sampleErrors as Array<{ row: number; message: string }>)
      : [],
    warnings: Array.isArray(job.warnings)
      ? (job.warnings as Array<{ row: number; field?: string; message: string }>)
      : [],
    brandsToCreate: creation.brands,
    categoriesToCreate: creation.categories,
    cancelRequested: job.cancelRequested,
    startedAt: job.startedAt ? job.startedAt.toISOString() : null,
    completedAt: job.completedAt ? job.completedAt.toISOString() : null,
    expiresAt: job.expiresAt ? job.expiresAt.toISOString() : null,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}
