import "dotenv/config";
import fsp from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient, type ImportJob } from "../src/generated/prisma/client";
import { getEnv } from "../src/lib/env";
import { uuidv7 } from "../src/lib/uuid";
import {
  categoryNameFromRef,
  normalizeManufacturer,
  productSlugFromParts,
  slugify,
} from "../src/lib/slug";
import {
  buildCreationMeta,
  parseCreationMeta,
} from "../src/server/import-meta";
import { BRAND_KNOWN_FIELDS, brandImportSchema } from "../src/schemas/brand";
import {
  CATEGORY_KNOWN_FIELDS,
  categoryImportSchema,
} from "../src/schemas/category";
import {
  PRODUCT_KNOWN_FIELDS,
  checkNsnWarnings,
  productImportSchema,
  resolveProductCategoryRefs,
} from "../src/schemas/product";
import {
  computeFileSha256,
  streamImportRecords,
} from "../src/server/import-stream";

const ADVISORY_LOCK_KEY = 981726354;
const STAGE_BATCH_ROWS = 1000;
const STAGE_BATCH_BYTES = 5 * 1024 * 1024; // 5 MB
const APPLY_BATCH_ROWS = 1000;
const MAX_ATTEMPTS = 3;
const POLL_INTERVAL_MS = 2000;
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

let shuttingDown = false;
process.on("SIGTERM", () => {
  log("info", "SIGTERM received; will exit after current batch.");
  shuttingDown = true;
});
process.on("SIGINT", () => {
  log("info", "SIGINT received; will exit after current batch.");
  shuttingDown = true;
});

function log(level: "info" | "warn" | "error", message: string, extra?: object) {
  console.log(
    JSON.stringify({
      level,
      service: "import-worker",
      message,
      ...extra,
      timestamp: new Date().toISOString(),
    })
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractExtra(
  input: Record<string, unknown>,
  known: Set<string>
): Record<string, unknown> | null {
  const extra: Record<string, unknown> = {};
  let hasExtra = false;
  for (const [k, v] of Object.entries(input)) {
    if (!known.has(k) && v !== undefined && v !== null && v !== "") {
      extra[k] = v;
      hasExtra = true;
    }
  }
  return hasExtra ? extra : null;
}

function mergeExtra(
  existing: unknown,
  incoming: unknown
): Record<string, unknown> | null {
  const base =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? (existing as Record<string, unknown>)
      : {};
  const add =
    incoming && typeof incoming === "object" && !Array.isArray(incoming)
      ? (incoming as Record<string, unknown>)
      : {};
  const merged = { ...base, ...add };
  return Object.keys(merged).length > 0 ? merged : null;
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Reads the ordered category references from a staged product row. Supports
 * the multi-category `categories` array and legacy single fields.
 */
function getProductCategoryRefs(p: Record<string, unknown>): string[] {
  if (Array.isArray(p.categories)) {
    const refs = p.categories
      .map((v) => String(v ?? "").trim())
      .filter((v) => v.length > 0);
    if (refs.length > 0) return refs;
  }
  const single = String(p.categorySlug ?? p.category ?? "").trim();
  return single ? [single] : [];
}

async function verifyAndStartStaging(db: PrismaClient, job: ImportJob) {
  if (!job.filePath) {
    await db.importJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        lastError: "Upload file path is missing",
        completedAt: new Date(),
      },
    });
    return;
  }

  const actualSha = await computeFileSha256(job.filePath);
  if (
    job.sha256Expected &&
    job.sha256Expected.toLowerCase() !== actualSha.toLowerCase()
  ) {
    await db.importJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        sha256Actual: actualSha,
        lastError: "SHA-256 checksum mismatch between browser and server",
        completedAt: new Date(),
      },
    });
    return;
  }

  await db.importJob.update({
    where: { id: job.id },
    data: {
      status: "STAGING",
      sha256Actual: actualSha,
      startedAt: job.startedAt ?? new Date(),
      attempts: 0,
      lastError: null,
    },
  });
}

async function runStaging(
  db: PrismaClient,
  job: ImportJob,
  maxXlsxRows: number
) {
  if (!job.filePath) throw new Error("Upload file path is missing");

  const startAfter = job.checkpointRow;
  let lastSeenRow = startAfter;
  let batch: Array<{
    jobId: string;
    rowNumber: number;
    matchKey: string | null;
    applyOrder: number;
    raw: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
    parsed: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
    error: string | null;
    warnings: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
  }> = [];
  let batchBytes = 0;

  const flushBatch = async (newCheckpoint: number) => {
    if (batch.length === 0) return;
    await db.$transaction(async (tx) => {
      await tx.importStaging.createMany({
        data: batch,
        skipDuplicates: true,
      });
      await tx.importJob.update({
        where: { id: job.id },
        data: {
          checkpointRow: newCheckpoint,
          attempts: 0,
        },
      });
    });
    batch = [];
    batchBytes = 0;
  };

  const knownFields =
    job.entity === "BRAND"
      ? BRAND_KNOWN_FIELDS
      : job.entity === "CATEGORY"
        ? CATEGORY_KNOWN_FIELDS
        : PRODUCT_KNOWN_FIELDS;

  for await (const rec of streamImportRecords(
    job.filePath,
    job.format,
    maxXlsxRows
  )) {
    if (rec.rowNumber <= startAfter) continue;
    lastSeenRow = rec.rowNumber;

    let matchKey: string | null = null;
    let parsedObj: Record<string, unknown> | null = null;
    let error: string | null = rec.error ?? null;
    const warnings: Array<{ row: number; field?: string; message: string }> = [];

    if (!error && rec.data) {
      const extra = extractExtra(rec.data, knownFields);

      if (job.entity === "BRAND") {
        const res = brandImportSchema.safeParse(rec.data);
        if (!res.success) {
          error = res.error.issues
            .map((i) => `${i.path.join(".") || "row"}: ${i.message}`)
            .join("; ");
        } else {
          const slug = res.data.slug ?? slugify(res.data.name);
          if (!slug) {
            error = "name: Cannot generate a usable slug";
          } else {
            matchKey = `slug:${slug}`;
            parsedObj = { ...res.data, slug, _extra: extra };
          }
        }
      } else if (job.entity === "CATEGORY") {
        const res = categoryImportSchema.safeParse(rec.data);
        if (!res.success) {
          error = res.error.issues
            .map((i) => `${i.path.join(".") || "row"}: ${i.message}`)
            .join("; ");
        } else {
          const slug = res.data.slug ?? slugify(res.data.name);
          if (!slug) {
            error = "name: Cannot generate a usable slug";
          } else {
            matchKey = `slug:${slug}`;
            parsedObj = { ...res.data, slug, _extra: extra };
          }
        }
      } else {
        const res = productImportSchema.safeParse(rec.data);
        if (!res.success) {
          error = res.error.issues
            .map((i) => `${i.path.join(".") || "row"}: ${i.message}`)
            .join("; ");
        } else {
          const categoryResult = resolveProductCategoryRefs(res.data);
          if (categoryResult.error) {
            error = categoryResult.error;
          } else {
            const maker = normalizeManufacturer(res.data.manufacturer);
            const slug =
              res.data.slug ?? productSlugFromParts(maker, res.data.partNumber);
            if (!slug) {
              error = "partNumber: Cannot generate a usable slug";
            } else {
              const makerKey = maker ? (slugify(maker) || maker.toLowerCase()) : "";
              matchKey = `pn:${res.data.partNumber}|m:${makerKey}`;
              for (const w of checkNsnWarnings(res.data.nsn, res.data.fsc)) {
                warnings.push({ row: rec.rowNumber, field: "nsn", message: w });
              }
              parsedObj = {
                ...res.data,
                slug,
                manufacturer: maker ?? undefined,
                _brandSlug: maker ? slugify(maker) : undefined,
                _extra: extra,
              };
              if (categoryResult.refs.length > 0) {
                parsedObj.categories = categoryResult.refs;
              }
            }
          }
        }
      }
    }

    const rowPayload = {
      jobId: job.id,
      rowNumber: rec.rowNumber,
      matchKey,
      applyOrder: 0,
      raw:
        rec.raw === null || rec.raw === undefined
          ? Prisma.DbNull
          : (rec.raw as Prisma.InputJsonValue),
      parsed:
        parsedObj === null
          ? Prisma.DbNull
          : (parsedObj as Prisma.InputJsonValue),
      error,
      warnings:
        warnings.length > 0
          ? (warnings as Prisma.InputJsonValue)
          : Prisma.DbNull,
    };

    const estBytes = Buffer.byteLength(JSON.stringify(rowPayload), "utf8");
    batch.push(rowPayload);
    batchBytes += estBytes;

    if (batch.length >= STAGE_BATCH_ROWS || batchBytes >= STAGE_BATCH_BYTES) {
      await flushBatch(rec.rowNumber);
      // Check graceful shutdown / cancel between batches
      const fresh = await db.importJob.findUnique({
        where: { id: job.id },
        select: { cancelRequested: true },
      });
      if (fresh?.cancelRequested) {
        await db.importJob.update({
          where: { id: job.id },
          data: { status: "CANCELLED", completedAt: new Date() },
        });
        return;
      }
      if (shuttingDown) {
        log("info", "Stopping staging cleanly at checkpoint", {
          jobId: job.id,
          checkpointRow: rec.rowNumber,
        });
        return;
      }
    }
  }

  await flushBatch(lastSeenRow);

  // Move straight into set-based review
  await runReview(db, job);
}

async function runReview(db: PrismaClient, job: ImportJob) {
  // 1. Mark rows that already have staging errors as rejected
  await db.$executeRaw`
    UPDATE import_staging
    SET action = 'reject'
    WHERE "jobId" = ${job.id} AND error IS NOT NULL
  `;

  // 2. Set-based duplicate detection inside the file:
  //    - PRODUCT: unique by partNumber + manufacturer (matchKey)
  //    - BRAND / CATEGORY: unique by slug (matchKey) AND case-insensitive name
  if (job.entity === "PRODUCT") {
    await db.$executeRaw`
      WITH dupes AS (
        SELECT "rowNumber",
               ROW_NUMBER() OVER (PARTITION BY "matchKey" ORDER BY "rowNumber") AS rn
        FROM import_staging
        WHERE "jobId" = ${job.id} AND error IS NULL AND "matchKey" IS NOT NULL
      )
      UPDATE import_staging s
      SET error = 'Duplicate partNumber and manufacturer within import file',
          action = 'reject'
      FROM dupes d
      WHERE s."jobId" = ${job.id}
        AND s."rowNumber" = d."rowNumber"
        AND d.rn > 1
    `;
    await db.$executeRaw`
      WITH dupes AS (
        SELECT "rowNumber",
               ROW_NUMBER() OVER (PARTITION BY (parsed->>'slug') ORDER BY "rowNumber") AS rn
        FROM import_staging
        WHERE "jobId" = ${job.id}
          AND error IS NULL
          AND parsed->>'slug' IS NOT NULL
          AND parsed->>'slug' <> ''
      )
      UPDATE import_staging s
      SET error = 'Duplicate slug within import file',
          action = 'reject'
      FROM dupes d
      WHERE s."jobId" = ${job.id}
        AND s."rowNumber" = d."rowNumber"
        AND d.rn > 1
    `;
  } else {
    await db.$executeRaw`
      WITH dupes AS (
        SELECT "rowNumber",
               ROW_NUMBER() OVER (PARTITION BY "matchKey" ORDER BY "rowNumber") AS rn
        FROM import_staging
        WHERE "jobId" = ${job.id} AND error IS NULL AND "matchKey" IS NOT NULL
      )
      UPDATE import_staging s
      SET error = 'Duplicate slug within import file',
          action = 'reject'
      FROM dupes d
      WHERE s."jobId" = ${job.id}
        AND s."rowNumber" = d."rowNumber"
        AND d.rn > 1
    `;
    await db.$executeRaw`
      WITH dupes AS (
        SELECT "rowNumber",
               ROW_NUMBER() OVER (PARTITION BY LOWER(parsed->>'name') ORDER BY "rowNumber") AS rn
        FROM import_staging
        WHERE "jobId" = ${job.id}
          AND error IS NULL
          AND parsed->>'name' IS NOT NULL
          AND parsed->>'name' <> ''
      )
      UPDATE import_staging s
      SET error = 'Duplicate name within import file',
          action = 'reject'
      FROM dupes d
      WHERE s."jobId" = ${job.id}
        AND s."rowNumber" = d."rowNumber"
        AND d.rn > 1
    `;
  }

  // 3. Set-based duplicate detection by explicit parsed id inside the file
  await db.$executeRaw`
    WITH dupes AS (
      SELECT "rowNumber",
             ROW_NUMBER() OVER (PARTITION BY (parsed->>'id') ORDER BY "rowNumber") AS rn
      FROM import_staging
      WHERE "jobId" = ${job.id}
        AND error IS NULL
        AND parsed->>'id' IS NOT NULL
        AND parsed->>'id' <> ''
    )
    UPDATE import_staging s
    SET error = 'Duplicate id within import file',
        action = 'reject'
    FROM dupes d
    WHERE s."jobId" = ${job.id}
      AND s."rowNumber" = d."rowNumber"
      AND d.rn > 1
  `;

  // 4. Match against existing records in live table & validate create/upsert mode
  const tableName =
    job.entity === "BRAND"
      ? "Brand"
      : job.entity === "CATEGORY"
        ? "Category"
        : "Product";

  if (job.entity === "PRODUCT") {
    // Products match by explicit id first
    await db.$executeRaw`
      UPDATE import_staging s
      SET "existingId" = t.id
      FROM "Product" t
      WHERE s."jobId" = ${job.id}
        AND s.error IS NULL
        AND s.parsed->>'id' IS NOT NULL
        AND t.id = s.parsed->>'id'
    `;

    // Otherwise match by the unique key: partNumber + manufacturer (brand)
    await db.$executeRaw`
      UPDATE import_staging s
      SET "existingId" = t.id
      FROM "Product" t
      WHERE s."jobId" = ${job.id}
        AND s.error IS NULL
        AND s."existingId" IS NULL
        AND s.parsed->>'partNumber' IS NOT NULL
        AND t."partNumber" = s.parsed->>'partNumber'
        AND (
          (s.parsed->>'manufacturer' IS NULL AND t."brandId" IS NULL)
          OR (
            s.parsed->>'manufacturer' IS NOT NULL
            AND t."brandId" IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM "Brand" b
              WHERE b.id = t."brandId"
                AND (
                  b.slug = s.parsed->>'_brandSlug'
                  OR LOWER(b.name) = LOWER(s.parsed->>'manufacturer')
                )
            )
          )
        )
    `;

    await db.$executeRaw`
      UPDATE import_staging s
      SET error = 'Part number is already taken by another product for this manufacturer',
          action = 'reject'
      FROM "Product" t
      WHERE s."jobId" = ${job.id}
        AND s.error IS NULL
        AND s."existingId" IS NOT NULL
        AND s.parsed->>'partNumber' = t."partNumber"
        AND t.id <> s."existingId"
        AND (
          (
            s.parsed->>'manufacturer' IS NULL
            AND (
              t."brandId" IS NULL
              OR EXISTS (
                SELECT 1
                FROM "Product" cur
                WHERE cur.id = s."existingId"
                  AND cur."brandId" = t."brandId"
              )
            )
          )
          OR (
            s.parsed->>'manufacturer' IS NOT NULL
            AND t."brandId" IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM "Brand" b
              WHERE b.id = t."brandId"
                AND (
                  b.slug = s.parsed->>'_brandSlug'
                  OR LOWER(b.name) = LOWER(s.parsed->>'manufacturer')
                )
            )
          )
        )
    `;

    await db.$executeRaw`
      UPDATE import_staging s
      SET error = 'Slug is already taken by another product',
          action = 'reject'
      FROM "Product" t
      WHERE s."jobId" = ${job.id}
        AND s.error IS NULL
        AND s.parsed->>'slug' = t.slug
        AND (s."existingId" IS NULL OR t.id <> s."existingId")
    `;
  } else {
    // Brands and Categories match by id, slug, or case-insensitive name
    await db.$executeRawUnsafe(
      `
      UPDATE import_staging s
      SET "existingId" = t.id
      FROM "${tableName}" t
      WHERE s."jobId" = $1
        AND s.error IS NULL
        AND (
          (s.parsed->>'id' IS NOT NULL AND t.id = s.parsed->>'id')
          OR (s.parsed->>'slug' IS NOT NULL AND t.slug = s.parsed->>'slug')
          OR (s.parsed->>'name' IS NOT NULL AND LOWER(t.name) = LOWER(s.parsed->>'name'))
        )
      `,
      job.id
    );

    // Detect slug or name taken by a different record
    await db.$executeRawUnsafe(
      `
      UPDATE import_staging s
      SET error = 'Slug is already taken by another record',
          action = 'reject'
      FROM "${tableName}" t
      WHERE s."jobId" = $1
        AND s.error IS NULL
        AND s."existingId" IS NOT NULL
        AND s.parsed->>'slug' = t.slug
        AND t.id <> s."existingId"
      `,
      job.id
    );

    await db.$executeRawUnsafe(
      `
      UPDATE import_staging s
      SET error = 'Name is already taken by another record',
          action = 'reject'
      FROM "${tableName}" t
      WHERE s."jobId" = $1
        AND s.error IS NULL
        AND s."existingId" IS NOT NULL
        AND LOWER(s.parsed->>'name') = LOWER(t.name)
        AND t.id <> s."existingId"
      `,
      job.id
    );
  }

  if (job.mode === "create") {
    await db.$executeRaw`
      UPDATE import_staging
      SET error = 'Record already exists (create mode)',
          action = 'reject'
      WHERE "jobId" = ${job.id} AND error IS NULL AND "existingId" IS NOT NULL
    `;
  }

  // Track missing brands/categories if needed for CATEGORY or PRODUCT
  const creationMeta = parseCreationMeta(
    job.brandsToCreate,
    job.createMissingBrands
  );
  const missingBrands = new Set<string>();
  const missingCategories = new Map<string, string>();
  if (job.entity === "PRODUCT" || job.entity === "CATEGORY") {
    const existingBrands = await db.brand.findMany({
      select: { id: true, slug: true, name: true },
    });
    const brandKeys = new Set<string>();
    for (const b of existingBrands) {
      brandKeys.add(b.id.toLowerCase());
      brandKeys.add(b.slug.toLowerCase());
      brandKeys.add(b.name.toLowerCase());
    }

    const categoryKeys = new Set<string>();
    if (job.entity === "PRODUCT") {
      const existingCategories = await db.category.findMany({
        select: { id: true, slug: true, name: true },
      });
      for (const c of existingCategories) {
        categoryKeys.add(c.id);
        categoryKeys.add(c.id.toLowerCase());
        categoryKeys.add(c.slug.toLowerCase());
        categoryKeys.add(c.name.toLowerCase());
      }
    }

    // Check references in chunks of 1000
    let cursor = 0;
    while (true) {
      const rows = await db.importStaging.findMany({
        where: {
          jobId: job.id,
          error: null,
          rowNumber: { gt: cursor },
        },
        orderBy: { rowNumber: "asc" },
        take: 1000,
        select: { rowNumber: true, parsed: true },
      });
      if (rows.length === 0) break;

      const toReject: Array<{ rowNumber: number; error: string }> = [];
      for (const row of rows) {
        cursor = row.rowNumber;
        const p = row.parsed as Record<string, unknown> | null;
        if (!p) continue;

        const maker = normalizeManufacturer(p.manufacturer);
        if (maker) {
          const found =
            brandKeys.has(maker.toLowerCase()) ||
            brandKeys.has(slugify(maker));
          if (!found) {
            if (creationMeta.createMissingBrands) {
              missingBrands.add(maker);
            } else {
              toReject.push({
                rowNumber: row.rowNumber,
                error: `Unknown brand "${maker}"`,
              });
              continue;
            }
          }
        }

        if (job.entity === "PRODUCT") {
          const catRefs = getProductCategoryRefs(p);
          let catReject: string | null = null;
          for (const catRef of catRefs) {
            const catSlug = slugify(catRef);
            const catFound =
              categoryKeys.has(catRef) ||
              categoryKeys.has(catRef.toLowerCase()) ||
              (catSlug !== "" && categoryKeys.has(catSlug));
            if (!catFound) {
              if (!creationMeta.createMissingCategories) {
                catReject = `Unknown category "${catRef}"`;
                break;
              }
              if (!catSlug) {
                catReject = `Cannot create category from invalid category reference "${catRef}"`;
                break;
              }
              missingCategories.set(
                catSlug,
                categoryNameFromRef(catRef) || catRef
              );
            }
          }
          if (catReject) {
            toReject.push({ rowNumber: row.rowNumber, error: catReject });
            continue;
          }
        }
      }

      if (toReject.length > 0) {
        await db.$transaction(
          toReject.map((r) =>
            db.importStaging.update({
              where: {
                jobId_rowNumber: { jobId: job.id, rowNumber: r.rowNumber },
              },
              data: { error: r.error, action: "reject" },
            })
          )
        );
      }
    }
  }

  // Classify remaining valid rows as insert vs update
  await db.$executeRaw`
    UPDATE import_staging
    SET action = CASE WHEN "existingId" IS NULL THEN 'insert' ELSE 'update' END
    WHERE "jobId" = ${job.id} AND error IS NULL
  `;

  // Compute summary counts, sample errors, and warnings
  const [countsRaw, sampleErrorRows, warningRows] = await Promise.all([
    db.$queryRaw<Array<{ action: string; cnt: bigint }>>`
      SELECT COALESCE(action, 'reject') AS action, COUNT(*)::bigint AS cnt
      FROM import_staging
      WHERE "jobId" = ${job.id}
      GROUP BY 1
    `,
    db.importStaging.findMany({
      where: { jobId: job.id, error: { not: null } },
      orderBy: { rowNumber: "asc" },
      take: 25,
      select: { rowNumber: true, error: true },
    }),
    db.importStaging.findMany({
      where: { jobId: job.id, warnings: { not: Prisma.DbNull } },
      orderBy: { rowNumber: "asc" },
      take: 25,
      select: { rowNumber: true, warnings: true },
    }),
  ]);

  const counts = { insert: 0, update: 0, skip: 0, reject: 0 };
  for (const r of countsRaw) {
    if (r.action === "insert") counts.insert = Number(r.cnt);
    else if (r.action === "update") counts.update = Number(r.cnt);
    else if (r.action === "skip") counts.skip = Number(r.cnt);
    else counts.reject += Number(r.cnt);
  }
  const totalRows = counts.insert + counts.update + counts.skip + counts.reject;

  const sampleErrors = sampleErrorRows.map((r) => ({
    row: r.rowNumber,
    message: r.error ?? "Invalid row",
  }));

  const warnings: Array<{ row: number; field?: string; message: string }> = [];
  for (const r of warningRows) {
    if (Array.isArray(r.warnings)) {
      for (const w of r.warnings) {
        if (w && typeof w === "object") {
          warnings.push(w as { row: number; field?: string; message: string });
        }
      }
    }
  }

  await db.importJob.update({
    where: { id: job.id },
    data: {
      status: "REVIEW",
      totalRows,
      toInsert: counts.insert,
      toUpdate: counts.update,
      toSkip: counts.skip,
      toReject: counts.reject,
      rejected: counts.reject,
      failed: counts.reject,
      sampleErrors: sampleErrors as unknown as Prisma.InputJsonValue,
      errors: sampleErrors as unknown as Prisma.InputJsonValue,
      warnings: warnings as unknown as Prisma.InputJsonValue,
      brandsToCreate: buildCreationMeta({
        createMissingBrands: creationMeta.createMissingBrands,
        createMissingCategories: creationMeta.createMissingCategories,
        brands: [...missingBrands],
        categories: [...missingCategories.values()],
      }) as unknown as Prisma.InputJsonValue,
      attempts: 0,
      lastError: null,
    },
  });

  log("info", "Job ready for review", {
    jobId: job.id,
    totalRows,
    ...counts,
  });
}

async function runApply(db: PrismaClient, job: ImportJob) {
  await db.importJob.update({
    where: { id: job.id },
    data: { status: "APPLYING", attempts: 0, lastError: null },
  });

  const creationMeta = parseCreationMeta(
    job.brandsToCreate,
    job.createMissingBrands
  );
  let cursor = job.applyCheckpointRow;
  let insertedTotal = job.inserted;
  let updatedTotal = job.updated;
  let skippedTotal = job.skipped;
  let rejectedTotal = job.rejected;

  while (true) {
    const batch = await db.importStaging.findMany({
      where: {
        jobId: job.id,
        rowNumber: { gt: cursor },
        action: { in: ["insert", "update"] },
      },
      orderBy: [{ applyOrder: "asc" }, { rowNumber: "asc" }],
      take: APPLY_BATCH_ROWS,
    });

    if (batch.length === 0) break;

    let batchInserted = 0;
    let batchUpdated = 0;
    let batchSkipped = 0;
    let batchRejected = 0;
    const maxRow = batch[batch.length - 1]!.rowNumber;

    await db.$transaction(
      async (tx) => {
        const brandCache = new Map<string, string>();
        const getOrCreateBrand = async (
          rawName: unknown
        ): Promise<string | undefined> => {
          const maker = normalizeManufacturer(rawName);
          if (!maker) return undefined;
          const bSlug = slugify(maker);
          if (brandCache.has(bSlug)) return brandCache.get(bSlug)!;
          const existing = await tx.brand.findFirst({
            where: {
              OR: [
                { slug: bSlug },
                { name: { equals: maker, mode: "insensitive" } },
              ],
            },
            select: { id: true },
          });
          if (existing) {
            brandCache.set(bSlug, existing.id);
            return existing.id;
          }
          if (creationMeta.createMissingBrands) {
            const created = await tx.brand.create({
              data: { id: uuidv7(), name: maker, slug: bSlug, status: "ACTIVE" },
              select: { id: true },
            });
            brandCache.set(bSlug, created.id);
            return created.id;
          }
          return undefined;
        };

        const categoryCache = new Map<string, string>();
        const getOrCreateCategory = async (
          rawRef: unknown
        ): Promise<string | undefined> => {
          const ref = String(rawRef ?? "").trim();
          if (!ref) return undefined;
          const refSlug = slugify(ref);
          const refName = categoryNameFromRef(ref) || ref;
          const cacheKey = refSlug || ref.toLowerCase();
          if (categoryCache.has(cacheKey)) return categoryCache.get(cacheKey)!;

          const categoryOr: Prisma.CategoryWhereInput[] = [
            { id: ref },
            { slug: ref.toLowerCase() },
            { name: { equals: ref, mode: "insensitive" } },
          ];
          if (refSlug && refSlug !== ref.toLowerCase()) {
            categoryOr.push({ slug: refSlug });
          }
          if (refName.toLowerCase() !== ref.toLowerCase()) {
            categoryOr.push({
              name: { equals: refName, mode: "insensitive" },
            });
          }
          const existing = await tx.category.findFirst({
            where: { OR: categoryOr },
            select: { id: true },
          });
          if (existing) {
            categoryCache.set(cacheKey, existing.id);
            return existing.id;
          }
          if (!creationMeta.createMissingCategories || !refSlug) {
            return undefined;
          }
          const created = await tx.category.create({
            data: {
              id: uuidv7(),
              name: refName,
              slug: refSlug,
              status: "ACTIVE",
            },
            select: { id: true },
          });
          categoryCache.set(cacheKey, created.id);
          return created.id;
        };

        for (const row of batch) {
          const p = row.parsed as Record<string, unknown> | null;
          if (!p) {
            await tx.importStaging.update({
              where: {
                jobId_rowNumber: { jobId: job.id, rowNumber: row.rowNumber },
              },
              data: { action: "reject", error: "Missing parsed data" },
            });
            batchRejected++;
            continue;
          }

          try {
            if (job.entity === "BRAND") {
              const incomingExtra = p._extra ?? null;
              if (row.existingId) {
                const cur = await tx.brand.findUnique({
                  where: { id: row.existingId },
                });
                if (!cur) {
                  throw new Error("Record disappeared before apply");
                }
                const nextName = (p.name as string | undefined) ?? cur.name;
                const nextSlug = (p.slug as string | undefined) ?? cur.slug;
                const nextDesc =
                  (p.description as string | undefined) ?? cur.description;
                const nextLogo = (p.logoUrl as string | undefined) ?? cur.logoUrl;
                const nextStatus =
                  (p.status as "DRAFT" | "ACTIVE" | "ARCHIVED" | undefined) ??
                  cur.status;
                const nextExtra = mergeExtra(cur.extra, incomingExtra);

                const changed =
                  nextName !== cur.name ||
                  nextSlug !== cur.slug ||
                  nextDesc !== cur.description ||
                  nextLogo !== cur.logoUrl ||
                  nextStatus !== cur.status ||
                  JSON.stringify(nextExtra) !== JSON.stringify(cur.extra);

                if (!changed) {
                  batchSkipped++;
                  await tx.importStaging.update({
                    where: {
                      jobId_rowNumber: { jobId: job.id, rowNumber: row.rowNumber },
                    },
                    data: { action: "skip" },
                  });
                } else {
                  await tx.brand.update({
                    where: { id: cur.id },
                    data: {
                      name: nextName,
                      slug: nextSlug,
                      description: nextDesc,
                      logoUrl: nextLogo,
                      status: nextStatus,
                      extra:
                        nextExtra === null
                          ? Prisma.DbNull
                          : (nextExtra as Prisma.InputJsonValue),
                      version: { increment: 1 },
                    },
                  });
                  if (nextName !== cur.name) {
                    await tx.product.updateMany({
                      where: { brandId: cur.id },
                      data: { updatedAt: new Date() },
                    });
                  }
                  batchUpdated++;
                }
              } else {
                await tx.brand.create({
                  data: {
                    id: (p.id as string | undefined) ?? uuidv7(),
                    name: String(p.name),
                    slug: String(p.slug),
                    description: (p.description as string | undefined) ?? null,
                    logoUrl: (p.logoUrl as string | undefined) ?? null,
                    status:
                      (p.status as "DRAFT" | "ACTIVE" | "ARCHIVED" | undefined) ??
                      "ACTIVE",
                    extra:
                      incomingExtra === null
                        ? Prisma.DbNull
                        : (incomingExtra as Prisma.InputJsonValue),
                  },
                });
                batchInserted++;
              }
            } else if (job.entity === "CATEGORY") {
              const incomingExtra = p._extra ?? null;
              const brandId = await getOrCreateBrand(p.manufacturer);
              const industryRefs = Array.isArray(p.industries)
                ? (p.industries as string[])
                : undefined;

              if (row.existingId) {
                const cur = await tx.category.findUnique({
                  where: { id: row.existingId },
                  include: { industries: { select: { id: true, slug: true } } },
                });
                if (!cur) throw new Error("Record disappeared before apply");

                const nextName = (p.name as string | undefined) ?? cur.name;
                const nextSlug = (p.slug as string | undefined) ?? cur.slug;
                const nextDesc =
                  (p.description as string | undefined) ?? cur.description;
                const nextLongDesc =
                  (p.longDescription as string | undefined) ??
                  cur.longDescription;
                const nextIcon = (p.icon as string | undefined) ?? cur.icon;
                const nextImage = (p.image as string | undefined) ?? cur.image;
                const nextFeatures =
                  Array.isArray(p.features) && p.features.length > 0
                    ? (p.features as string[])
                    : cur.features;
                const nextClients =
                  Array.isArray(p.clients) && p.clients.length > 0
                    ? (p.clients as string[])
                    : cur.clients;
                const nextFsc = (p.fsc as string | undefined) ?? cur.fsc;
                const nextPartCount =
                  p.partCount !== undefined
                    ? Number(p.partCount)
                    : cur.partCount;
                const nextSortOrder =
                  p.sortOrder !== undefined
                    ? Number(p.sortOrder)
                    : cur.sortOrder;
                const nextStatus =
                  (p.status as "DRAFT" | "ACTIVE" | "ARCHIVED" | undefined) ??
                  cur.status;
                const nextExtra = mergeExtra(cur.extra, incomingExtra);

                const changed =
                  nextName !== cur.name ||
                  nextSlug !== cur.slug ||
                  nextDesc !== cur.description ||
                  nextLongDesc !== cur.longDescription ||
                  nextIcon !== cur.icon ||
                  nextImage !== cur.image ||
                  !arraysEqual(nextFeatures, cur.features) ||
                  !arraysEqual(nextClients, cur.clients) ||
                  nextFsc !== cur.fsc ||
                  false ||
                  nextPartCount !== cur.partCount ||
                  nextSortOrder !== cur.sortOrder ||
                  nextStatus !== cur.status ||
                  JSON.stringify(nextExtra) !== JSON.stringify(cur.extra);

                if (!changed && !industryRefs) {
                  batchSkipped++;
                  await tx.importStaging.update({
                    where: {
                      jobId_rowNumber: { jobId: job.id, rowNumber: row.rowNumber },
                    },
                    data: { action: "skip" },
                  });
                } else {
                  let indIds: string[] | undefined = undefined;
                  if (industryRefs && industryRefs.length > 0) {
                    const found = await tx.category.findMany({
                      where: {
                        OR: [
                          { id: { in: industryRefs } },
                          { slug: { in: industryRefs.map((s) => s.toLowerCase()) } },
                        ],
                      },
                      select: { id: true },
                    });
                    indIds = found.map((f) => f.id);
                  }
                  await tx.category.update({
                    where: { id: cur.id },
                    data: {
                      name: nextName,
                      slug: nextSlug,
                      description: nextDesc,
                      longDescription: nextLongDesc,
                      icon: nextIcon,
                      image: nextImage,
                      features: nextFeatures,
                      clients: nextClients,
                      fsc: nextFsc,
                      partCount: nextPartCount,
                      sortOrder: nextSortOrder,
                      status: nextStatus,
                      extra:
                        nextExtra === null
                          ? Prisma.DbNull
                          : (nextExtra as Prisma.InputJsonValue),
                      version: { increment: 1 },
                      ...(indIds && indIds.length > 0
                        ? { industries: { set: indIds.map((id) => ({ id })) } }
                        : {}),
                    },
                  });
                  if (
                    nextSlug !== cur.slug ||
                    nextName !== cur.name
                  ) {
                    await tx.product.updateMany({
                      where: { categories: { some: { categoryId: cur.id } } },
                      data: { updatedAt: new Date() },
                    });
                  }
                  batchUpdated++;
                }
              } else {
                let indIds: string[] = [];
                if (industryRefs && industryRefs.length > 0) {
                  const found = await tx.category.findMany({
                    where: {
                      OR: [
                        { id: { in: industryRefs } },
                        { slug: { in: industryRefs.map((s) => s.toLowerCase()) } },
                      ],
                    },
                    select: { id: true },
                  });
                  indIds = found.map((f) => f.id);
                }
                await tx.category.create({
                  data: {
                    id: (p.id as string | undefined) ?? uuidv7(),
                    name: String(p.name),
                    slug: String(p.slug),
                    description: (p.description as string | undefined) ?? null,
                    longDescription:
                      (p.longDescription as string | undefined) ?? null,
                    icon: (p.icon as string | undefined) ?? null,
                    image: (p.image as string | undefined) ?? null,
                    features: (p.features as string[] | undefined) ?? [],
                    clients: (p.clients as string[] | undefined) ?? [],
                    fsc: (p.fsc as string | undefined) ?? null,
                    partCount:
                      p.partCount !== undefined ? Number(p.partCount) : null,
                    sortOrder:
                      p.sortOrder !== undefined ? Number(p.sortOrder) : 0,
                    status:
                      (p.status as "DRAFT" | "ACTIVE" | "ARCHIVED" | undefined) ??
                      "ACTIVE",
                    extra:
                      incomingExtra === null
                        ? Prisma.DbNull
                        : (incomingExtra as Prisma.InputJsonValue),
                    ...(indIds.length > 0
                      ? { industries: { connect: indIds.map((id) => ({ id })) } }
                      : {}),
                  },
                });
                batchInserted++;
              }
            } else {
              // PRODUCT
              const incomingExtra = p._extra ?? null;
              const brandId = await getOrCreateBrand(p.manufacturer);
              const catRefs = getProductCategoryRefs(p);
              const categoryIds: string[] = [];
              for (const catRef of catRefs) {
                const resolved = await getOrCreateCategory(catRef);
                if (resolved && !categoryIds.includes(resolved)) {
                  categoryIds.push(resolved);
                }
              }

              if (row.existingId) {
                const cur = await tx.product.findUnique({
                  where: { id: row.existingId },
                  include: {
                    categories: {
                      orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }],
                    },
                  },
                });
                if (!cur) throw new Error("Record disappeared before apply");

                const nextPn =
                  (p.partNumber as string | undefined) ?? cur.partNumber;
                const nextSlug = (p.slug as string | undefined) ?? cur.slug;
                const nextShort =
                  (p.shortDescription as string | undefined) ??
                  cur.shortDescription;
                const nextDisplay =
                  (p.displayTitle as string | undefined) ?? cur.displayTitle;
                const nextDesc =
                  (p.description as string | undefined) ?? cur.description;
                const nextNsn = (p.nsn as string | undefined) ?? cur.nsn;
                const nextCage = (p.cage as string | undefined) ?? cur.cage;
                const nextFsg = (p.fsg as string | undefined) ?? cur.fsg;
                const nextFsc = (p.fsc as string | undefined) ?? cur.fsc;
                const nextType = (p.type as string | undefined) ?? cur.type;
                const nextTypeSlug =
                  (p.typeSlug as string | undefined) ?? cur.typeSlug;
                const nextCond =
                  (p.condition as string | undefined) ?? cur.condition;
                const nextStock =
                  (p.stockStatus as string | undefined) ?? cur.stockStatus;
                const nextQty =
                  p.quantityAvailable !== undefined
                    ? Number(p.quantityAvailable)
                    : cur.quantityAvailable;
                const nextImage =
                  (p.imageUrl as string | undefined) ?? cur.imageUrl;
                const nextCross =
                  Array.isArray(p.crossReferences) &&
                  p.crossReferences.length > 0
                    ? (p.crossReferences as string[])
                    : cur.crossReferences;
                const nextTags =
                  Array.isArray(p.tags) && p.tags.length > 0
                    ? (p.tags as string[])
                    : cur.tags;
                const nextSpecs =
                  p.specifications !== undefined
                    ? p.specifications
                    : cur.specifications;
                const nextBrandId = brandId ?? cur.brandId;
                const curCategoryIds = cur.categories.map((c) => c.categoryId);
                // Blank/missing category values never erase stored categories.
                const nextCategoryIds =
                  categoryIds.length > 0 ? categoryIds : curCategoryIds;
                const nextStatus =
                  (p.status as "DRAFT" | "ACTIVE" | "ARCHIVED" | undefined) ??
                  cur.status;
                const nextExtra = mergeExtra(cur.extra, incomingExtra);

                const changed =
                  nextPn !== cur.partNumber ||
                  nextSlug !== cur.slug ||
                  nextShort !== cur.shortDescription ||
                  nextDisplay !== cur.displayTitle ||
                  nextDesc !== cur.description ||
                  nextNsn !== cur.nsn ||
                  nextCage !== cur.cage ||
                  nextFsg !== cur.fsg ||
                  nextFsc !== cur.fsc ||
                  nextType !== cur.type ||
                  nextTypeSlug !== cur.typeSlug ||
                  nextCond !== cur.condition ||
                  nextStock !== cur.stockStatus ||
                  nextQty !== cur.quantityAvailable ||
                  nextImage !== cur.imageUrl ||
                  !arraysEqual(nextCross, cur.crossReferences) ||
                  !arraysEqual(nextTags, cur.tags) ||
                  JSON.stringify(nextSpecs) !==
                    JSON.stringify(cur.specifications) ||
                  false ||
                  !arraysEqual(nextCategoryIds, curCategoryIds) ||
                  nextStatus !== cur.status ||
                  JSON.stringify(nextExtra) !== JSON.stringify(cur.extra);

                if (!changed) {
                  batchSkipped++;
                  await tx.importStaging.update({
                    where: {
                      jobId_rowNumber: { jobId: job.id, rowNumber: row.rowNumber },
                    },
                    data: { action: "skip" },
                  });
                } else {
                  await tx.product.update({
                    where: { id: cur.id },
                    data: {
                      partNumber: nextPn,
                      slug: nextSlug,
                      shortDescription: nextShort,
                      displayTitle: nextDisplay,
                      description: nextDesc,
                      nsn: nextNsn,
                      cage: nextCage,
                      fsg: nextFsg,
                      fsc: nextFsc,
                      type: nextType,
                      typeSlug: nextTypeSlug,
                      condition: nextCond,
                      stockStatus: nextStock,
                      quantityAvailable: nextQty,
                      imageUrl: nextImage,
                      crossReferences: nextCross,
                      tags: nextTags,
                      specifications:
                        nextSpecs === null
                          ? Prisma.DbNull
                          : (nextSpecs as Prisma.InputJsonValue),
                      brandId: nextBrandId,
                      status: nextStatus,
                      extra:
                        nextExtra === null
                          ? Prisma.DbNull
                          : (nextExtra as Prisma.InputJsonValue),
                      version: { increment: 1 },
                    },
                  });
                  if (!arraysEqual(nextCategoryIds, curCategoryIds)) {
                    await tx.productCategory.deleteMany({
                      where: { productId: cur.id },
                    });
                    if (nextCategoryIds.length > 0) {
                      await tx.productCategory.createMany({
                        data: nextCategoryIds.map((categoryIdValue, index) => ({
                          productId: cur.id,
                          categoryId: categoryIdValue,
                          isPrimary: index === 0,
                          sortOrder: index,
                        })),
                      });
                    }
                  }
                  batchUpdated++;
                }
              } else {
                const newProductId =
                  (p.id as string | undefined) ?? uuidv7();
                await tx.product.create({
                  data: {
                    id: newProductId,
                    partNumber: String(p.partNumber),
                    slug: String(p.slug),
                    shortDescription: String(p.shortDescription),
                    displayTitle: (p.displayTitle as string | undefined) ?? null,
                    description: (p.description as string | undefined) ?? null,
                    nsn: (p.nsn as string | undefined) ?? null,
                    cage: (p.cage as string | undefined) ?? null,
                    fsg: (p.fsg as string | undefined) ?? null,
                    fsc: (p.fsc as string | undefined) ?? null,
                    type: (p.type as string | undefined) ?? null,
                    typeSlug: (p.typeSlug as string | undefined) ?? null,
                    condition: (p.condition as string | undefined) ?? null,
                    stockStatus: (p.stockStatus as string | undefined) ?? null,
                    quantityAvailable:
                      p.quantityAvailable !== undefined
                        ? Number(p.quantityAvailable)
                        : null,
                    imageUrl: (p.imageUrl as string | undefined) ?? null,
                    crossReferences:
                      (p.crossReferences as string[] | undefined) ?? [],
                    tags: (p.tags as string[] | undefined) ?? [],
                    specifications:
                      p.specifications === undefined
                        ? Prisma.DbNull
                        : (p.specifications as Prisma.InputJsonValue),
                    brandId: brandId ?? null,
                    status:
                      (p.status as "DRAFT" | "ACTIVE" | "ARCHIVED" | undefined) ??
                      "ACTIVE",
                    extra:
                      incomingExtra === null
                        ? Prisma.DbNull
                        : (incomingExtra as Prisma.InputJsonValue),
                    ...(p.createdAt
                      ? { createdAt: new Date(String(p.createdAt)) }
                      : {}),
                  },
                });
                if (categoryIds.length > 0) {
                  await tx.productCategory.createMany({
                    data: categoryIds.map((categoryIdValue, index) => ({
                      productId: newProductId,
                      categoryId: categoryIdValue,
                      isPrimary: index === 0,
                      sortOrder: index,
                    })),
                  });
                }
                batchInserted++;
              }
            }
          } catch (rowErr) {
            const msg =
              rowErr instanceof Error ? rowErr.message : "Apply conflict";
            await tx.importStaging.update({
              where: {
                jobId_rowNumber: { jobId: job.id, rowNumber: row.rowNumber },
              },
              data: { action: "reject", error: msg },
            });
            batchRejected++;
          }
        }

        insertedTotal += batchInserted;
        updatedTotal += batchUpdated;
        skippedTotal += batchSkipped;
        rejectedTotal += batchRejected;

        await tx.importJob.update({
          where: { id: job.id },
          data: {
            applyCheckpointRow: maxRow,
            inserted: insertedTotal,
            created: insertedTotal,
            updated: updatedTotal,
            skipped: skippedTotal,
            rejected: rejectedTotal,
            failed: rejectedTotal,
            attempts: 0,
          },
        });
      },
      { timeout: 60_000 }
    );

    cursor = maxRow;

    const fresh = await db.importJob.findUnique({
      where: { id: job.id },
      select: { cancelRequested: true },
    });
    if (fresh?.cancelRequested) {
      await db.importJob.update({
        where: { id: job.id },
        data: { status: "CANCELLED", completedAt: new Date() },
      });
      return;
    }
    if (shuttingDown) {
      log("info", "Stopping apply cleanly at checkpoint", {
        jobId: job.id,
        applyCheckpointRow: cursor,
      });
      return;
    }
  }

  // Final invariant check
  const accounted = insertedTotal + updatedTotal + skippedTotal + rejectedTotal;
  if (accounted !== job.totalRows) {
    await db.importJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        lastError: `Row count invariant mismatch: ${accounted} != ${job.totalRows}`,
        completedAt: new Date(),
      },
    });
    return;
  }

  await db.importJob.update({
    where: { id: job.id },
    data: {
      status: "COMPLETED",
      inserted: insertedTotal,
      created: insertedTotal,
      updated: updatedTotal,
      skipped: skippedTotal,
      rejected: rejectedTotal,
      failed: rejectedTotal,
      completedAt: new Date(),
    },
  });

  log("info", "Job completed", {
    jobId: job.id,
    inserted: insertedTotal,
    updated: updatedTotal,
    skipped: skippedTotal,
    rejected: rejectedTotal,
  });
}

async function runMaintenance(
  db: PrismaClient,
  uploadDir: string,
  incompleteHours: number
) {
  try {
    // 1. Delete expired uploaded files & staging rows
    const expiredJobs = await db.importJob.findMany({
      where: {
        expiresAt: { lt: new Date() },
        status: { in: ["COMPLETED", "FAILED", "CANCELLED"] },
        filePath: { not: null },
      },
      select: { id: true, filePath: true },
    });
    for (const j of expiredJobs) {
      if (j.filePath) {
        await fsp.unlink(j.filePath).catch(() => {});
        await fsp.unlink(`${j.filePath}.json`).catch(() => {});
      }
      await db.importStaging.deleteMany({ where: { jobId: j.id } });
      await db.importJob.update({
        where: { id: j.id },
        data: { filePath: null },
      });
    }

    // 2. Delete incomplete tus uploads older than incompleteHours
    const cutoff = Date.now() - incompleteHours * 60 * 60 * 1000;
    const entries = await fsp.readdir(uploadDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.endsWith(".json")) continue;
      const full = path.join(uploadDir, entry.name);
      const stat = await fsp.stat(full).catch(() => null);
      if (!stat || stat.mtimeMs >= cutoff) continue;
      const linked = await db.importJob.findUnique({
        where: { uploadId: entry.name },
        select: { id: true },
      });
      if (!linked) {
        await fsp.unlink(full).catch(() => {});
        await fsp.unlink(`${full}.json`).catch(() => {});
      }
    }
  } catch (err) {
    log("warn", "Maintenance pass failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function main() {
  const env = getEnv();
  await fsp.mkdir(env.UPLOAD_DIR, { recursive: true });

  const lockClient = new pg.Client({ connectionString: env.DATABASE_URL });
  await lockClient.connect();

  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });

  log("info", "Import worker started", {
    uploadDir: env.UPLOAD_DIR,
    maxBytes: env.IMPORT_MAX_BYTES,
  });

  let lastCleanup = 0;

  try {
    while (!shuttingDown) {
      const lockRes = await lockClient.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1) AS locked",
        [ADVISORY_LOCK_KEY]
      );
      if (!lockRes.rows[0]?.locked) {
        await sleep(POLL_INTERVAL_MS);
        continue;
      }

      try {
        if (Date.now() - lastCleanup >= CLEANUP_INTERVAL_MS) {
          await runMaintenance(db, env.UPLOAD_DIR, env.IMPORT_INCOMPLETE_HOURS);
          lastCleanup = Date.now();
        }

        const job = await db.importJob.findFirst({
          where: {
            status: {
              in: ["STAGING", "APPLYING", "APPLY_QUEUED", "UPLOADED"],
            },
          },
          orderBy: { createdAt: "asc" },
        });

        if (!job) {
          await sleep(POLL_INTERVAL_MS);
          continue;
        }

        log("info", "Processing job", { jobId: job.id, status: job.status });

        try {
          if (job.status === "UPLOADED") {
            await verifyAndStartStaging(db, job);
          } else if (job.status === "STAGING") {
            await runStaging(db, job, env.IMPORT_MAX_XLSX_ROWS);
          } else if (job.status === "APPLY_QUEUED" || job.status === "APPLYING") {
            await runApply(db, job);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const nextAttempts = job.attempts + 1;
          log("error", "Job error", {
            jobId: job.id,
            status: job.status,
            attempts: nextAttempts,
            error: msg,
          });

          if (nextAttempts >= MAX_ATTEMPTS) {
            await db.importJob.update({
              where: { id: job.id },
              data: {
                status: "FAILED",
                attempts: nextAttempts,
                lastError: `Failed after ${MAX_ATTEMPTS} attempts: ${msg}`,
                completedAt: new Date(),
              },
            });
          } else {
            await db.importJob.update({
              where: { id: job.id },
              data: { attempts: nextAttempts, lastError: msg },
            });
            await sleep(Math.min(15_000, 2000 * nextAttempts));
          }
        }
      } finally {
        await lockClient
          .query("SELECT pg_advisory_unlock($1)", [ADVISORY_LOCK_KEY])
          .catch(() => {});
      }
    }
  } finally {
    await db.$disconnect();
    await lockClient.end();
    log("info", "Import worker exited cleanly.");
  }
}

main().catch((err) => {
  log("error", "Fatal worker error", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
