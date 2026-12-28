import { describe, expect, it } from "vitest";
import {
  categoryNameFromRef,
  isValidId,
  isValidSlug,
  isValidUrlOrSitePath,
  normalizeManufacturer,
  productSlugFromParts,
  slugify,
} from "@/lib/slug";

describe("slug utilities", () => {
  it("slugifies names cleanly with accents stripped", () => {
    expect(slugify("Pratt & Whitney")).toBe("pratt-whitney");
    expect(slugify("Aéro-Derivative / LM2500")).toBe("aero-derivative-lm2500");
    expect(slugify("  HOT-8473F  ")).toBe("hot-8473f");
  });

  it("normalizes manufacturer values according to spec", () => {
    expect(normalizeManufacturer("")).toBeNull();
    expect(normalizeManufacturer("  ")).toBeNull();
    expect(normalizeManufacturer("NA")).toBeNull();
    expect(normalizeManufacturer("N/A")).toBeNull();
    expect(normalizeManufacturer("na")).toBeNull();
    expect(normalizeManufacturer("Various")).toBe("Various");
    expect(normalizeManufacturer("  General Electric ")).toBe("General Electric");
  });

  it("validates IDs up to 64 chars of letters, digits, hyphen, underscore", () => {
    expect(isValidId("prod-01001")).toBe(true);
    expect(isValidId("cat_lm2500")).toBe(true);
    expect(isValidId("")).toBe(false);
    expect(isValidId("bad id with spaces")).toBe(false);
    expect(isValidId("a".repeat(65))).toBe(false);
  });

  it("validates slugs", () => {
    expect(isValidSlug("lm2500")).toBe(true);
    expect(isValidSlug("various-hot-8473f")).toBe(true);
    expect(isValidSlug("UPPER")).toBe(false);
    expect(isValidSlug("-leading")).toBe(false);
  });

  it("validates URLs and single-slash site paths while rejecting protocol-relative //", () => {
    expect(isValidUrlOrSitePath("https://example.com/a.png")).toBe(true);
    expect(isValidUrlOrSitePath("http://example.com/doc.pdf")).toBe(true);
    expect(isValidUrlOrSitePath("/images/categories/lm2500.jpg")).toBe(true);
    expect(isValidUrlOrSitePath("//evil.com/x.png")).toBe(false);
    expect(isValidUrlOrSitePath("javascript:alert(1)")).toBe(false);
    expect(isValidUrlOrSitePath("relative/path.jpg")).toBe(false);
  });

  it("builds product slugs from brand and part number", () => {
    expect(productSlugFromParts("Various", "HOT-8473F")).toBe("various-hot-8473f");
    expect(productSlugFromParts(null, "HOT-8473F")).toBe("hot-8473f");
  });

  it("derives readable category names from product references", () => {
    expect(categoryNameFromRef("hot-stock")).toBe("Hot Stock");
    expect(categoryNameFromRef("Hydraulic Pumps")).toBe("Hydraulic Pumps");
    expect(categoryNameFromRef("lm2500")).toBe("Lm2500");
    expect(categoryNameFromRef("  ")).toBe("");
  });
});
