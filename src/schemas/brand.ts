import { z } from "zod";
import {
  emptyToUndefined,
  nullableTextSchema,
  nullableUrlOrPathSchema,
  optionalIdSchema,
  optionalSlugSchema,
  optionalTextSchema,
  optionalUrlOrPathSchema,
  statusSchema,
  versionSchema,
} from "./common";

export const brandImportSchema = z.object({
  id: optionalIdSchema,
  name: z.preprocess(
    emptyToUndefined,
    z.string().min(1, "Brand name is required").max(200)
  ),
  slug: optionalSlugSchema,
  description: optionalTextSchema,
  logoUrl: optionalUrlOrPathSchema,
  status: z.preprocess(emptyToUndefined, statusSchema.optional()),
});

export const brandPatchSchema = z
  .object({
    version: versionSchema,
    name: z.string().trim().min(1, "Brand name is required").max(200).optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid slug")
      .optional(),
    description: nullableTextSchema,
    logoUrl: nullableUrlOrPathSchema,
    status: statusSchema.optional(),
  })
  .strict();

export type BrandImportInput = z.infer<typeof brandImportSchema>;
export type BrandPatchInput = z.infer<typeof brandPatchSchema>;

export const BRAND_KNOWN_FIELDS = new Set([
  "id",
  "name",
  "slug",
  "description",
  "logoUrl",
  "status",
]);
