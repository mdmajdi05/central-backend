import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Server as TusServer } from "@tus/server";
import { FileStore } from "@tus/file-store";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { buildCreationMeta } from "@/server/import-meta";
import type { Entity, Prisma } from "@/generated/prisma/client";

const ALLOWED_FORMATS = new Set(["ndjson", "csv", "json", "xlsx"]);

function parseBoolMeta(value: unknown, fallback: boolean): boolean {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0") return false;
  }
  if (typeof value === "boolean") return value;
  return fallback;
}

function normalizeFormat(fileName: string, metaFormat?: string | null): string {
  const candidate = (metaFormat ?? "").trim().toLowerCase();
  if (ALLOWED_FORMATS.has(candidate)) return candidate;
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".ndjson") || lower.endsWith(".jsonl")) return "ndjson";
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".json")) return "json";
  return "";
}

function parseEntityMeta(raw?: string | null): Entity | null {
  switch ((raw ?? "").trim().toUpperCase()) {
    case "BRAND":
    case "BRANDS":
      return "BRAND";
    case "CATEGORY":
    case "CATEGORIES":
      return "CATEGORY";
    case "PRODUCT":
    case "PRODUCTS":
      return "PRODUCT";
    default:
      return null;
  }
}

async function checkFreeDiskSpace(
  dir: string,
  requiredBytes: number
): Promise<{ ok: boolean; freeBytes: number }> {
  await fsp.mkdir(dir, { recursive: true });
  try {
    const stats = await fsp.statfs(dir);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    return { ok: freeBytes >= requiredBytes, freeBytes };
  } catch {
    // Fallback if statfs is unavailable on an older filesystem
    return { ok: true, freeBytes: requiredBytes };
  }
}

let cachedServer: TusServer | null = null;
let cachedUploadDir: string | null = null;

export function getTusServer(): TusServer {
  const env = getEnv();
  if (cachedServer && cachedUploadDir === env.UPLOAD_DIR) {
    return cachedServer;
  }

  fs.mkdirSync(env.UPLOAD_DIR, { recursive: true });

  const server = new TusServer({
    path: "/api/admin/uploads",
    datastore: new FileStore({ directory: env.UPLOAD_DIR }),
    respectForwardedHeaders: true,
    maxSize: env.IMPORT_MAX_BYTES,
    onUploadCreate: async (_req, upload) => {
      const meta = upload.metadata ?? {};
      const fileName = String(meta.filename ?? "").trim();
      const entity = parseEntityMeta(meta.entity);
      const format = normalizeFormat(fileName, meta.format);
      const mode = String(meta.mode ?? "create").toLowerCase();

      if (!entity) {
        throw {
          status_code: 400,
          body: JSON.stringify({
            error: { code: "BAD_REQUEST", message: "Invalid or missing entity metadata" },
          }),
        };
      }
      if (!format) {
        throw {
          status_code: 415,
          body: JSON.stringify({
            error: {
              code: "UNSUPPORTED_FILE_TYPE",
              message: "Only .ndjson, .csv, .json, and .xlsx files are supported",
            },
          }),
        };
      }
      if (mode !== "create" && mode !== "upsert") {
        throw {
          status_code: 400,
          body: JSON.stringify({
            error: { code: "BAD_REQUEST", message: "mode must be 'create' or 'upsert'" },
          }),
        };
      }

      const size = upload.size ?? 0;
      if (format === "xlsx" && size > env.IMPORT_MAX_XLSX_BYTES) {
        throw {
          status_code: 413,
          body: JSON.stringify({
            error: {
              code: "FILE_TOO_LARGE",
              message: `XLSX files are limited to ${Math.round(env.IMPORT_MAX_XLSX_BYTES / (1024 * 1024))} MB. Use NDJSON, CSV, or JSON array for larger files.`,
            },
          }),
        };
      }
      if (size > env.IMPORT_MAX_BYTES) {
        throw {
          status_code: 413,
          body: JSON.stringify({
            error: {
              code: "FILE_TOO_LARGE",
              message: `File exceeds maximum allowed size of ${Math.round(env.IMPORT_MAX_BYTES / (1024 * 1024))} MB`,
            },
          }),
        };
      }

      const requiredBytes = size * env.IMPORT_MIN_DISK_MULTIPLIER;
      const disk = await checkFreeDiskSpace(env.UPLOAD_DIR, requiredBytes);
      if (!disk.ok) {
        throw {
          status_code: 507,
          body: JSON.stringify({
            error: {
              code: "INSUFFICIENT_STORAGE",
              message: `Not enough free disk space. Need at least ${env.IMPORT_MIN_DISK_MULTIPLIER}x the file size.`,
            },
          }),
        };
      }

      return {};
    },
    onUploadFinish: async (_req, upload) => {
      const meta = upload.metadata ?? {};
      const entity = parseEntityMeta(meta.entity) ?? "PRODUCT";
      // Never use client fileName as a disk path; store only as display metadata
      const displayFileName = path.basename(String(meta.filename ?? upload.id));
      const format = normalizeFormat(displayFileName, meta.format) || "json";
      const mode = String(meta.mode ?? "create").toLowerCase() === "upsert" ? "upsert" : "create";
      const createMissingBrands =
        entity === "BRAND" ? false : parseBoolMeta(meta.createMissingBrands, true);
      const createMissingCategories =
        entity === "PRODUCT"
          ? parseBoolMeta(meta.createMissingCategories, true)
          : false;
      const sha256Expected = meta.sha256 ? String(meta.sha256).trim().toLowerCase() : null;
      const storedPath = path.join(env.UPLOAD_DIR, upload.id);
      const expiresAt = new Date(
        Date.now() + env.IMPORT_RETENTION_DAYS * 24 * 60 * 60 * 1000
      );

      // Idempotent: one ImportJob per uploadId
      await db.importJob.upsert({
        where: { uploadId: upload.id },
        update: {},
        create: {
          uploadId: upload.id,
          entity,
          fileName: displayFileName,
          format,
          filePath: storedPath,
          fileSize: BigInt(upload.size ?? 0),
          sha256Expected,
          mode,
          createMissingBrands,
          brandsToCreate: buildCreationMeta({
            createMissingBrands,
            createMissingCategories,
            brands: [],
            categories: [],
          }) as unknown as Prisma.InputJsonValue,
          status: "UPLOADED",
          expiresAt,
        },
      });

      return {};
    },
  });

  cachedServer = server;
  cachedUploadDir = env.UPLOAD_DIR;
  return server;
}
