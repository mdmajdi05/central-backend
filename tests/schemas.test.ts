import { describe, expect, it } from "vitest";
import { brandImportSchema, brandPatchSchema } from "@/schemas/brand";
import { categoryImportSchema } from "@/schemas/category";
import {
  checkNsnWarnings,
  computeProductDerived,
  productImportSchema,
  productPatchSchema,
  resolveProductCategoryRefs,
} from "@/schemas/product";
import { bulkActionSchema } from "@/schemas/common";

describe("schemas", () => {
  it("validates brand import and trims strings", () => {
    const parsed = brandImportSchema.parse({
      name: "  General Electric  ",
      logoUrl: "/images/ge.png",
      description: "   ",
    });
    expect(parsed.name).toBe("General Electric");
    expect(parsed.description).toBeUndefined();
  });

  it("rejects unknown fields in brand PATCH bodies", () => {
    const result = brandPatchSchema.safeParse({
      version: 1,
      name: "GE",
      websiteUrl: "https://ge.com",
    });
    expect(result.success).toBe(false);
  });

  it("validates simplified category import", () => {
    const parsed = categoryImportSchema.parse({
      name: "PW/MPA FT8",
      slug: "pw-mpa-ft8",
      manufacturer: "Pratt & Whitney",
      industries: ["power-generation"],
      fsc: "3110",
    });
    expect(parsed.name).toBe("PW/MPA FT8");
    expect(parsed.fsc).toBe("3110");
  });

  it("uppercases partNumber in product import", () => {
    const ok = productImportSchema.parse({
      partNumber: "hot-8473f",
      shortDescription: "Turbine blade",
    });
    expect(ok.partNumber).toBe("HOT-8473F");
  });

  it("rejects removed fields and missing version in product PATCH", () => {
    expect(productPatchSchema.safeParse({ shortDescription: "x" }).success).toBe(
      false
    );
    expect(
      productPatchSchema.safeParse({ version: 1, unitPrice: 10 }).success
    ).toBe(false);
    expect(
      productPatchSchema.safeParse({ version: 1, description: null }).success
    ).toBe(true);
  });

  it("accepts ordered categoryIds in product PATCH and rejects duplicates", () => {
    const ok = productPatchSchema.parse({
      version: 2,
      categoryIds: ["cat-a", "cat-b"],
    });
    expect(ok.categoryIds).toEqual(["cat-a", "cat-b"]);

    expect(
      productPatchSchema.parse({ version: 2, categoryIds: [] }).categoryIds
    ).toEqual([]);

    expect(
      productPatchSchema.safeParse({
        version: 2,
        categoryIds: ["cat-a", "cat-a"],
      }).success
    ).toBe(false);

    expect(
      productPatchSchema.safeParse({ version: 2, categoryIds: "cat-a" }).success
    ).toBe(false);

    // Legacy single categoryId remains accepted.
    expect(
      productPatchSchema.parse({ version: 2, categoryId: "cat-a" }).categoryId
    ).toBe("cat-a");
    expect(
      productPatchSchema.parse({ version: 2, categoryId: null }).categoryId
    ).toBeNull();
  });

  it("parses multi-category product import fields", () => {
    const parsed = productImportSchema.parse({
      partNumber: "hot-8473f",
      shortDescription: "Turbine blade",
      categories: ["lm2500", "hot-stock"],
    });
    expect(parsed.categories).toEqual(["lm2500", "hot-stock"]);

    const legacy = productImportSchema.parse({
      partNumber: "hot-8473f",
      shortDescription: "Turbine blade",
      categorySlug: "lm2500",
    });
    expect(legacy.categories).toBeUndefined();
  });

  it("resolves legacy and multi-category import references", () => {
    expect(resolveProductCategoryRefs({ categories: ["a", "b"] })).toEqual({
      refs: ["a", "b"],
    });
    expect(
      resolveProductCategoryRefs({ categorySlug: "a", category: "a" })
    ).toEqual({ refs: ["a"] });
    expect(
      resolveProductCategoryRefs({ categorySlug: "a", category: "b" }).error
    ).toMatch(/differ/i);
    expect(
      resolveProductCategoryRefs({
        categories: ["a", "b"],
        categorySlug: "a",
      })
    ).toEqual({ refs: ["a", "b"] });
    expect(
      resolveProductCategoryRefs({
        categories: ["a", "b"],
        categorySlug: "c",
      }).error
    ).toMatch(/conflicts/i);
    expect(resolveProductCategoryRefs({})).toEqual({ refs: [] });
  });

  it("validates bulk action schema for status change and delete", () => {
    expect(
      bulkActionSchema.safeParse({
        action: "setStatus",
        ids: ["id-1", "id-2"],
        status: "ARCHIVED",
      }).success
    ).toBe(true);
    expect(
      bulkActionSchema.safeParse({ action: "delete", ids: ["id-1"] }).success
    ).toBe(true);
    expect(bulkActionSchema.safeParse({ action: "delete", ids: [] }).success).toBe(
      false
    );
  });

  it("computes derived product fields and NSN warnings", () => {
    const derived = computeProductDerived({
      id: "prod-01001",
      description: "Full desc",
      tags: ["turbine", "blade"],
      nsn: "2840-01-234-5678",
      cage: "1A2B3",
    });
    expect(derived.recordDescription).toBe("Full desc");
    expect(derived.keywords).toBe("turbine blade");
    expect(derived.aliases).toEqual(["2840-01-234-5678", "1A2B3", "prod-01001"]);

    expect(checkNsnWarnings("2840-01-234-5678", "2840")).toEqual([]);
    expect(checkNsnWarnings("2840-01-234-5678", "9999").length).toBe(1);
    expect(checkNsnWarnings("BAD-NSN", undefined).length).toBe(1);
  });
});
