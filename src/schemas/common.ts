import { z } from "zod";
import { isValidId, isValidSlug, isValidUrlOrSitePath } from "@/lib/slug";

export const statusSchema = z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]);
export const entitySchema = z.enum(["PRODUCT", "CATEGORY", "BRAND"]);

/** Trims a string and converts empty strings to undefined. */
export function emptyToUndefined(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** Trims a string and converts empty strings to null (for PATCH clearable fields). */
export function emptyToNull(value: unknown): unknown {
  if (value === null) return null;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export const optionalIdSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .refine(isValidId, "ID must be 1-64 chars of letters, digits, '-' or '_'")
    .optional()
);

export const optionalSlugSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .toLowerCase()
    .refine(isValidSlug, "Slug must be lowercase letters, digits, and hyphens")
    .optional()
);

export const urlOrPathSchema = z
  .string()
  .trim()
  .refine(
    isValidUrlOrSitePath,
    "Must be an http(s) URL or a site path starting with a single '/'"
  );

export const optionalUrlOrPathSchema = z.preprocess(
  emptyToUndefined,
  urlOrPathSchema.optional()
);

export const nullableUrlOrPathSchema = z.preprocess(
  emptyToNull,
  urlOrPathSchema.nullable().optional()
);

export const optionalTextSchema = z.preprocess(
  emptyToUndefined,
  z.string().optional()
);

export const nullableTextSchema = z.preprocess(
  emptyToNull,
  z.string().nullable().optional()
);

export const stringArraySchema = z.preprocess((v) => {
  if (v === undefined || v === null || v === "") return undefined;
  if (Array.isArray(v)) {
    return v
      .map((item) => String(item ?? "").trim())
      .filter((item) => item.length > 0);
  }
  return v;
}, z.array(z.string()).optional());

export const versionSchema = z.number().int().min(1);

export const bulkActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("setStatus"),
      ids: z.array(z.string().min(1)).min(1).max(500),
      status: statusSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("delete"),
      ids: z.array(z.string().min(1)).min(1).max(500),
    })
    .strict(),
]);

export type BulkActionInput = z.infer<typeof bulkActionSchema>;
