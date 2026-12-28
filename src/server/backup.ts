import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";

const execFileAsync = promisify(execFile);

export interface InternalBackupInfo {
  exists: boolean;
  fileName?: string;
  sizeBytes?: number;
  createdAt?: string;
}

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number" || typeof value === "bigint") {
    return String(value);
  }
  if (value instanceof Date) {
    return `'${value.toISOString().replace(/'/g, "''")}'::timestamptz`;
  }
  if (Array.isArray(value)) {
    const elems = value.map((v) =>
      `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
    );
    return `'{${elems.join(",")}}'::text[]`.replace(/''/g, "''");
  }
  if (typeof value === "object") {
    const json = JSON.stringify(value).replace(/'/g, "''");
    return `'${json}'::jsonb`;
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

function formatTableInserts(
  tableName: string,
  columns: string[],
  rows: Record<string, unknown>[]
): string {
  if (rows.length === 0) return `-- ${tableName}: 0 rows\n`;
  const quotedCols = columns.map((c) => `"${c}"`).join(", ");
  const lines: string[] = [`-- ${tableName}: ${rows.length} rows`];
  for (const row of rows) {
    const vals = columns.map((c) => sqlLiteral(row[c])).join(", ");
    lines.push(
      `INSERT INTO "${tableName}" (${quotedCols}) VALUES (${vals}) ON CONFLICT DO NOTHING;`
    );
  }
  return lines.join("\n") + "\n";
}

function buildBackupFileName(): string {
  const istParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => istParts.find((p) => p.type === t)?.value ?? "00";
  return `catalog-backup-${get("year")}${get("month")}${get("day")}-${get("hour")}${get("minute")}${get("second")}-IST.sql`;
}

async function tryPgDump(databaseUrl: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "pg_dump",
      [
        "--dbname",
        databaseUrl,
        "--format=plain",
        "--no-owner",
        "--no-acl",
        "--exclude-table=public.Session",
        "--exclude-table=public.rate_limits",
      ],
      { maxBuffer: 256 * 1024 * 1024 }
    );
    if (stdout && stdout.trim().length > 0) {
      return stdout;
    }
    return null;
  } catch {
    return null;
  }
}

async function buildPureSqlDump(): Promise<string> {
  const [
    brands,
    categories,
    categoryIndustries,
    products,
    productCategories,
    importJobs,
  ] = await Promise.all([
    db.brand.findMany({ orderBy: { createdAt: "asc" } }),
    db.category.findMany({ orderBy: { createdAt: "asc" } }),
    db.$queryRaw<Array<{ A: string; B: string }>>`
      SELECT "A", "B" FROM "_CategoryIndustries"
    `,
    db.product.findMany({ orderBy: { createdAt: "asc" } }),
    db.productCategory.findMany({
      orderBy: [{ productId: "asc" }, { categoryId: "asc" }],
    }),
    db.importJob.findMany({ orderBy: { createdAt: "asc" } }),
  ]);

  const chunks: string[] = [
    `-- Catalog Admin SQL Backup`,
    `-- Generated at: ${new Date().toISOString()}`,
    `-- Note: Ephemeral tables (Session, rate_limits) and secrets (Admin, ApiToken) are excluded.`,
    `BEGIN;`,
    ``,
    formatTableInserts(
      "Brand",
      [
        "id",
        "name",
        "slug",
        "description",
        "logoUrl",
        "extra",
        "status",
        "version",
        "createdAt",
        "updatedAt",
      ],
      brands as unknown as Record<string, unknown>[]
    ),
    formatTableInserts(
      "Category",
      [
        "id",
        "name",
        "slug",
        "description",
        "longDescription",
        "icon",
        "image",
        "features",
        "clients",
        "fsc",
        "brandId",
        "partCount",
        "sortOrder",
        "extra",
        "status",
        "version",
        "createdAt",
        "updatedAt",
      ],
      categories as unknown as Record<string, unknown>[]
    ),
    formatTableInserts(
      "_CategoryIndustries",
      ["A", "B"],
      categoryIndustries as unknown as Record<string, unknown>[]
    ),
    formatTableInserts(
      "Product",
      [
        "id",
        "partNumber",
        "slug",
        "shortDescription",
        "displayTitle",
        "description",
        "nsn",
        "cage",
        "fsg",
        "fsc",
        "type",
        "typeSlug",
        "condition",
        "stockStatus",
        "quantityAvailable",
        "imageUrl",
        "crossReferences",
        "tags",
        "specifications",
        "extra",
        "brandId",
        "status",
        "version",
        "createdAt",
        "updatedAt",
      ],
      products as unknown as Record<string, unknown>[]
    ),
    formatTableInserts(
      "ProductCategory",
      ["productId", "categoryId", "isPrimary", "sortOrder", "createdAt"],
      productCategories as unknown as Record<string, unknown>[]
    ),
    formatTableInserts(
      "ImportJob",
      [
        "id",
        "uploadId",
        "entity",
        "fileName",
        "format",
        "fileSize",
        "mode",
        "createMissingBrands",
        "status",
        "totalRows",
        "inserted",
        "updated",
        "skipped",
        "rejected",
        "failed",
        "created",
        "errors",
        "sampleErrors",
        "warnings",
        "brandsToCreate",
        "createdAt",
        "updatedAt",
        "completedAt",
      ],
      importJobs as unknown as Record<string, unknown>[]
    ),
    `COMMIT;`,
    ``,
  ];

  return chunks.join("\n");
}

export async function generateSqlBackup(): Promise<{
  fileName: string;
  sql: string;
}> {
  const env = getEnv();
  const fileName = buildBackupFileName();
  const pgDump = await tryPgDump(env.DATABASE_URL);
  const sql = pgDump ?? (await buildPureSqlDump());
  return { fileName, sql };
}

/**
 * Saves the SQL backup internally inside BACKUP_DIR and deletes all previous .sql backups.
 */
export async function saveInternalBackup(): Promise<InternalBackupInfo> {
  const env = getEnv();
  const backupDir = env.BACKUP_DIR;
  await fs.mkdir(backupDir, { recursive: true });

  const { fileName, sql } = await generateSqlBackup();

  // Delete all previous .sql backup files in backupDir
  const entries = await fs.readdir(backupDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith(".sql")) {
      await fs.unlink(path.join(backupDir, entry.name)).catch(() => {});
    }
  }

  const targetPath = path.join(backupDir, fileName);
  const buffer = Buffer.from(sql, "utf8");
  await fs.writeFile(targetPath, buffer);

  const stat = await fs.stat(targetPath);
  return {
    exists: true,
    fileName,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

export async function getLatestInternalBackup(): Promise<InternalBackupInfo> {
  const env = getEnv();
  const backupDir = env.BACKUP_DIR;
  try {
    const entries = await fs.readdir(backupDir, { withFileTypes: true });
    const sqlFiles = entries.filter(
      (e) => e.isFile() && e.name.toLowerCase().endsWith(".sql")
    );
    if (sqlFiles.length === 0) return { exists: false };

    let latest: { name: string; mtime: Date; size: number } | null = null;
    for (const f of sqlFiles) {
      const stat = await fs.stat(path.join(backupDir, f.name));
      if (!latest || stat.mtime > latest.mtime) {
        latest = { name: f.name, mtime: stat.mtime, size: stat.size };
      }
    }
    if (!latest) return { exists: false };
    return {
      exists: true,
      fileName: latest.name,
      sizeBytes: latest.size,
      createdAt: latest.mtime.toISOString(),
    };
  } catch {
    return { exists: false };
  }
}
