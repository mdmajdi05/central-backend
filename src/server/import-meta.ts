export interface ImportCreationMeta {
  createMissingBrands: boolean;
  createMissingCategories: boolean;
  brands: string[];
  categories: string[];
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/**
 * Reads import creation options and preview lists from the existing
 * ImportJob.brandsToCreate JSON column. Older jobs stored a plain string array
 * there, so that shape remains supported as a fallback.
 */
export function parseCreationMeta(
  value: unknown,
  fallbackCreateMissingBrands: boolean
): ImportCreationMeta {
  if (Array.isArray(value)) {
    return {
      createMissingBrands: fallbackCreateMissingBrands,
      createMissingCategories: false,
      brands: toStringArray(value),
      categories: [],
    };
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return {
      createMissingBrands:
        typeof obj.createMissingBrands === "boolean"
          ? obj.createMissingBrands
          : fallbackCreateMissingBrands,
      createMissingCategories: obj.createMissingCategories === true,
      brands: toStringArray(obj.brands),
      categories: toStringArray(obj.categories),
    };
  }
  return {
    createMissingBrands: fallbackCreateMissingBrands,
    createMissingCategories: false,
    brands: [],
    categories: [],
  };
}

export function buildCreationMeta(
  meta: ImportCreationMeta
): ImportCreationMeta & { version: 2 } {
  return {
    version: 2,
    createMissingBrands: meta.createMissingBrands,
    createMissingCategories: meta.createMissingCategories,
    brands: Array.from(new Set(meta.brands)),
    categories: Array.from(new Set(meta.categories)),
  };
}
