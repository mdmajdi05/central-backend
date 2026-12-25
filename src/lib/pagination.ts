import { z } from "zod";

export const pageLimitSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const syncQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
});

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function buildPaginationMeta(
  page: number,
  limit: number,
  total: number
): PaginationMeta {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

export interface SyncCursor {
  updatedAt: Date;
  id: string;
}

export function encodeCursor(updatedAt: Date, id: string): string {
  const payload = JSON.stringify({ t: updatedAt.toISOString(), i: id });
  return Buffer.from(payload, "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): SyncCursor | null {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = JSON.parse(raw) as { t?: unknown; i?: unknown };
    if (typeof parsed.t !== "string" || typeof parsed.i !== "string") {
      return null;
    }
    const date = new Date(parsed.t);
    if (Number.isNaN(date.getTime()) || !parsed.i) {
      return null;
    }
    return { updatedAt: date, id: parsed.i };
  } catch {
    return null;
  }
}

export function parseSort(
  sortParam: string | undefined,
  allowedFields: readonly string[],
  defaultField = "createdAt",
  defaultDir: "asc" | "desc" = "desc"
): { field: string; direction: "asc" | "desc" } | null {
  if (!sortParam || !sortParam.trim()) {
    return { field: defaultField, direction: defaultDir };
  }
  const trimmed = sortParam.trim();
  const isDesc = trimmed.startsWith("-");
  const field = isDesc ? trimmed.slice(1) : trimmed;
  if (!allowedFields.includes(field)) {
    return null;
  }
  return { field, direction: isDesc ? "desc" : "asc" };
}
