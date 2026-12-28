export function slugify(input: string): string {
  return String(input ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function normalizeManufacturer(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed || /^(na|n\/a)$/i.test(trimmed)) return null;
  return trimmed;
}

export function isValidId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

export function isValidSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function isValidUrlOrSitePath(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/")) {
    return !trimmed.startsWith("//");
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function productSlugFromParts(
  brand: string | null | undefined,
  partNumber: string
): string {
  const prefix = brand ? slugify(brand) : "";
  const pn = slugify(partNumber);
  return prefix ? `${prefix}-${pn}` : pn;
}

/**
 * Derives a readable category name from a reference coming from a product row.
 * Values that already look like a display name are kept; slug-like values are
 * converted from "hot-stock" to "Hot Stock".
 */
export function categoryNameFromRef(ref: string): string {
  const trimmed = String(ref ?? "").trim();
  if (!trimmed) return "";
  const looksLikeSlug = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/.test(trimmed);
  const source = looksLikeSlug ? trimmed.replace(/[_-]+/g, " ") : trimmed;
  return source
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      if (/[A-Z]/.test(word.slice(1))) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}
