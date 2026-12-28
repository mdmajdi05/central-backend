import { describe, expect, it } from "vitest";
import { buildCreationMeta, parseCreationMeta } from "@/server/import-meta";

describe("import creation metadata", () => {
  it("parses the legacy string-array brandsToCreate shape", () => {
    expect(parseCreationMeta(["General Electric"], true)).toEqual({
      createMissingBrands: true,
      createMissingCategories: false,
      brands: ["General Electric"],
      categories: [],
    });
  });

  it("round-trips the version 2 object shape and deduplicates lists", () => {
    const built = buildCreationMeta({
      createMissingBrands: true,
      createMissingCategories: true,
      brands: ["GE", "GE"],
      categories: ["Hot Stock", "Hot Stock"],
    });
    expect(built).toEqual({
      version: 2,
      createMissingBrands: true,
      createMissingCategories: true,
      brands: ["GE"],
      categories: ["Hot Stock"],
    });
    expect(parseCreationMeta(built, false)).toEqual({
      createMissingBrands: true,
      createMissingCategories: true,
      brands: ["GE"],
      categories: ["Hot Stock"],
    });
  });

  it("falls back to the column flag for missing values", () => {
    expect(parseCreationMeta(null, true)).toEqual({
      createMissingBrands: true,
      createMissingCategories: false,
      brands: [],
      categories: [],
    });
  });
});
