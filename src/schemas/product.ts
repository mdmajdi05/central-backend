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

const optionalNonNegInt = z.preprocess((v) => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isNaN(n) ? v : n;
}, z.number().int().min(0, "Must be 0 or more").optional());

const nullableNonNegInt = z.preprocess((v) => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isNaN(n) ? v : n;
}, z.number().int().min(0, "Must be 0 or more").nullable().optional());

const codeTextSchema = z.preprocess((v) => {
  if (v === undefined || v === null || v === "") return undefined;
  return String(v).trim();
}, z.string().optional());

const nullableCodeTextSchema = z.preprocess((v) => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  return String(v).trim();
}, z.string().nullable().optional());

export const specificationsSchema = z.record(
  z.string(),
  z.union([z.string(), z.array(z.string())])
);

const optionalSpecificationsSchema = z.preprocess((v) => {
  if (v === undefined || v === null || v === "") return undefined;
  return v;
}, specificationsSchema.optional());

const nullableSpecificationsSchema = z.preprocess((v) => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  return v;
}, specificationsSchema.nullable().optional());

const MAX_PRODUCT_CATEGORIES = 100;

const categoryIdsSchema = z.preprocess((v) => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return [];
  if (!Array.isArray(v)) return v;
  return v
    .map((item) => (typeof item === "string" ? item.trim() : item))
    .filter((item) => !(typeof item === "string" && item.length === 0));
},
z
  .array(z.string().min(1, "Category ID is required"))
  .max(MAX_PRODUCT_CATEGORIES, `A product can have at most ${MAX_PRODUCT_CATEGORIES} categories`)
  .refine(
    (ids) => new Set(ids).size === ids.length,
    "Duplicate category IDs are not allowed"
  ).optional());

export const productImportSchema = z.object({
  id: optionalIdSchema,
  partNumber: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
    z.string().min(1, "Part number is required").max(120)
  ),
  slug: optionalSlugSchema,
  shortDescription: z.preprocess(
    emptyToUndefined,
    z.string().min(1, "Short description is required").max(500)
  ),
  displayTitle: optionalTextSchema,
  description: optionalTextSchema,
  nsn: codeTextSchema,
  cage: codeTextSchema,
  fsg: codeTextSchema,
  fsc: codeTextSchema,
  type: optionalTextSchema,
  typeSlug: optionalSlugSchema,
  condition: optionalTextSchema,
  stockStatus: optionalTextSchema,
  manufacturer: optionalTextSchema,
  categorySlug: optionalTextSchema,
  category: optionalTextSchema,
  categories: stringArraySchema,
  quantityAvailable: optionalNonNegInt,
  imageUrl: optionalUrlOrPathSchema,
  crossReferences: stringArraySchema,
  tags: stringArraySchema,
  specifications: optionalSpecificationsSchema,
  status: z.preprocess(emptyToUndefined, statusSchema.optional()),
  createdAt: z.preprocess(
    emptyToUndefined,
    z.string().datetime({ offset: true }).or(z.string().date()).optional()
  ),
  // Ignored / derived inputs allowed without failing validation:
  updatedAt: z.unknown().optional(),
  recordDescription: z.unknown().optional(),
  keywords: z.unknown().optional(),
  aliases: z.unknown().optional(),
});

export const productPatchSchema = z
  .object({
    version: versionSchema,
    partNumber: z
      .string()
      .trim()
      .toUpperCase()
      .min(1, "Part number is required")
      .max(120)
      .optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid slug")
      .optional(),
    shortDescription: z
      .string()
      .trim()
      .min(1, "Short description is required")
      .max(500)
      .optional(),
    displayTitle: nullableTextSchema,
    description: nullableTextSchema,
    nsn: nullableCodeTextSchema,
    cage: nullableCodeTextSchema,
    fsg: nullableCodeTextSchema,
    fsc: nullableCodeTextSchema,
    type: nullableTextSchema,
    typeSlug: z.preprocess(
      emptyToNull,
      z
        .string()
        .toLowerCase()
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid typeSlug")
        .nullable()
        .optional()
    ),
    condition: nullableTextSchema,
    stockStatus: nullableTextSchema,
    quantityAvailable: nullableNonNegInt,
    imageUrl: nullableUrlOrPathSchema,
    crossReferences: z.array(z.string().trim().min(1)).optional(),
    tags: z.array(z.string().trim().min(1)).optional(),
    specifications: nullableSpecificationsSchema,
    brandId: z.preprocess(emptyToNull, z.string().nullable().optional()),
    categoryId: z.preprocess(emptyToNull, z.string().nullable().optional()),
    categoryIds: categoryIdsSchema,
    status: statusSchema.optional(),
  })
  .strict();

export type ProductImportInput = z.infer<typeof productImportSchema>;
export type ProductPatchInput = z.infer<typeof productPatchSchema>;

export const PRODUCT_KNOWN_FIELDS = new Set([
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
  "manufacturer",
  "categorySlug",
  "category",
  "categories",
  "quantityAvailable",
  "imageUrl",
  "crossReferences",
  "tags",
  "specifications",
  "status",
  "createdAt",
  "updatedAt",
  "recordDescription",
  "keywords",
  "aliases",
]);

/**
 * Resolves the ordered category references for an imported product row.
 * `categories` (array) is the canonical multi-category field, ordered with
 * the primary category first. Legacy single `categorySlug` / `category` fields
 * remain supported; if both are supplied they must agree with categories[0].
 */
export function resolveProductCategoryRefs(input: {
  categories?: string[];
  categorySlug?: string;
  category?: string;
}): { refs: string[]; error?: string } {
  if (
    input.categorySlug &&
    input.category &&
    input.categorySlug !== input.category
  ) {
    return {
      refs: [],
      error: `categorySlug ("${input.categorySlug}") and category ("${input.category}") differ`,
    };
  }
  const single = input.categorySlug ?? input.category;
  const list = input.categories ?? [];
  if (list.length > 0) {
    if (single && single !== list[0]) {
      return {
        refs: [],
        error: `category ("${single}") conflicts with categories[0] ("${list[0]}")`,
      };
    }
    if (list.length > MAX_PRODUCT_CATEGORIES) {
      return {
        refs: [],
        error: `A product can have at most ${MAX_PRODUCT_CATEGORIES} categories`,
      };
    }
    return { refs: list };
  }
  return { refs: single ? [single] : [] };
}

export function computeProductDerived(p: {
  id: string;
  description: string | null;
  tags: string[];
  nsn: string | null;
  cage: string | null;
}) {
  return {
    recordDescription: p.description ?? null,
    keywords: p.tags.join(" "),
    aliases: [p.nsn, p.cage, p.id].filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0
    ),
  };
}

export function checkNsnWarnings(
  nsn: string | undefined,
  fsc: string | undefined
): string[] {
  const warnings: string[] = [];
  if (!nsn) return warnings;
  if (!/^\d{4}-\d{2}-\d{3}-\d{4}$/.test(nsn)) {
    warnings.push(`NSN "${nsn}" is not in standard NNNN-NN-NNN-NNNN format`);
  } else if (fsc && nsn.slice(0, 4) !== fsc.trim()) {
    warnings.push(
      `NSN "${nsn}" first four digits do not match FSC "${fsc.trim()}"`
    );
  }
  return warnings;
}
