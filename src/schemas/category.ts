import { z } from "zod";
import {
  emptyToNull,
  emptyToUndefined,
  nullableTextSchema,
  nullableUrlOrPathSchema,
  optionalIdSchema,
  optionalSlugSchema,
  optionalTextSchema,
  optionalUrlOrPathSchema,
  statusSchema,
  stringArraySchema,
  versionSchema,
} from "./common";

const optionalIntSchema = z.preprocess((v) => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isNaN(n) ? v : n;
}, z.number().int().min(0).optional());

const nullableIntSchema = z.preprocess((v) => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isNaN(n) ? v : n;
}, z.number().int().min(0).nullable().optional());

const codeTextSchema = z.preprocess((v) => {
  if (v === undefined || v === null || v === "") return undefined;
  return String(v).trim();
}, z.string().optional());

const nullableCodeTextSchema = z.preprocess((v) => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  return String(v).trim();
}, z.string().nullable().optional());

export const categoryImportSchema = z.object({
  id: optionalIdSchema,
  name: z.preprocess(
    emptyToUndefined,
    z.string().min(1, "Category name is required").max(200)
  ),
  slug: optionalSlugSchema,
  description: optionalTextSchema,
  longDescription: optionalTextSchema,
  icon: optionalTextSchema,
  image: optionalUrlOrPathSchema,
  features: stringArraySchema,
  clients: stringArraySchema,
  fsc: codeTextSchema,
  manufacturer: optionalTextSchema,
  industries: stringArraySchema,
  partCount: optionalIntSchema,
  sortOrder: z.preprocess((v) => {
    if (v === undefined || v === null || v === "") return undefined;
    const n = typeof v === "number" ? v : Number(String(v).trim());
    return Number.isNaN(n) ? v : n;
  }, z.number().int().optional()),
  status: z.preprocess(emptyToUndefined, statusSchema.optional()),
});

export const categoryPatchSchema = z
  .object({
    version: versionSchema,
    name: z
      .string()
      .trim()
      .min(1, "Category name is required")
      .max(200)
      .optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid slug")
      .optional(),
    description: nullableTextSchema,
    longDescription: nullableTextSchema,
    icon: nullableTextSchema,
    image: nullableUrlOrPathSchema,
    features: z.array(z.string().trim().min(1)).optional(),
    clients: z.array(z.string().trim().min(1)).optional(),
    fsc: nullableCodeTextSchema,
    brandId: z.preprocess(emptyToNull, z.string().nullable().optional()),
    partCount: nullableIntSchema,
    sortOrder: z.number().int().optional(),
    industries: z.array(z.string().trim().min(1)).optional(),
    status: statusSchema.optional(),
  })
  .strict();

export type CategoryImportInput = z.infer<typeof categoryImportSchema>;
export type CategoryPatchInput = z.infer<typeof categoryPatchSchema>;

export const CATEGORY_KNOWN_FIELDS = new Set([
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
  "manufacturer",
  "industries",
  "partCount",
  "sortOrder",
  "status",
]);
