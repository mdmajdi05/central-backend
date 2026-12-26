import path from "node:path";
import { z } from "zod";

const ONE_GB = 1_073_741_824;
const TEN_MB = 10_485_760;

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  APP_URL: z.url("APP_URL must be a valid URL"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),
  RATE_LIMIT_DEFAULT_PER_MIN: z.coerce.number().int().positive().default(120),
  UPLOAD_DIR: z.string().min(1).default(path.join(process.cwd(), "uploads")),
  BACKUP_DIR: z.string().min(1).default(path.join(process.cwd(), "backups")),
  IMPORT_MAX_BYTES: z.coerce.number().int().positive().default(ONE_GB),
  IMPORT_MAX_XLSX_BYTES: z.coerce.number().int().positive().default(TEN_MB),
  IMPORT_MAX_XLSX_ROWS: z.coerce.number().int().positive().default(5000),
  IMPORT_RETENTION_DAYS: z.coerce.number().int().positive().default(7),
  IMPORT_MIN_DISK_MULTIPLIER: z.coerce.number().int().positive().default(5),
  IMPORT_INCOMPLETE_HOURS: z.coerce.number().int().positive().default(24),
  IMPORT_CHUNK_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(8 * 1024 * 1024),
  REDIS_URL: z.url("REDIS_URL must be a valid URL").optional(),
  CACHE_WEBHOOK_SECRET: z.string().min(1).optional(),
  CACHE_WEBHOOK_URL: z.url("CACHE_WEBHOOK_URL must be a valid URL").optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv && process.env.NODE_ENV !== "test") {
    return cachedEnv;
  }

  const parsed = envSchema.safeParse({
    DATABASE_URL: process.env.DATABASE_URL,
    APP_URL: process.env.APP_URL,
    SESSION_TTL_HOURS: process.env.SESSION_TTL_HOURS,
    RATE_LIMIT_DEFAULT_PER_MIN: process.env.RATE_LIMIT_DEFAULT_PER_MIN,
    UPLOAD_DIR: process.env.UPLOAD_DIR,
    BACKUP_DIR: process.env.BACKUP_DIR,
    IMPORT_MAX_BYTES: process.env.IMPORT_MAX_BYTES,
    IMPORT_MAX_XLSX_BYTES: process.env.IMPORT_MAX_XLSX_BYTES,
    IMPORT_MAX_XLSX_ROWS: process.env.IMPORT_MAX_XLSX_ROWS,
    IMPORT_RETENTION_DAYS: process.env.IMPORT_RETENTION_DAYS,
    IMPORT_MIN_DISK_MULTIPLIER: process.env.IMPORT_MIN_DISK_MULTIPLIER,
    IMPORT_INCOMPLETE_HOURS: process.env.IMPORT_INCOMPLETE_HOURS,
    IMPORT_CHUNK_BYTES: process.env.IMPORT_CHUNK_BYTES,
    REDIS_URL: process.env.REDIS_URL,
    CACHE_WEBHOOK_SECRET: process.env.CACHE_WEBHOOK_SECRET || undefined,
    CACHE_WEBHOOK_URL: process.env.CACHE_WEBHOOK_URL || undefined,
  });

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  if (process.env.NODE_ENV !== "test") {
    cachedEnv = parsed.data;
  }
  return parsed.data;
}

export function getNormalizedAppOrigin(): string {
  const url = new URL(getEnv().APP_URL);
  return url.origin;
}
