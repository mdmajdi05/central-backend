import { describe, expect, it } from "vitest";
import {
  buildPaginationMeta,
  decodeCursor,
  encodeCursor,
  pageLimitSchema,
  parseSort,
} from "@/lib/pagination";

describe("pagination helpers", () => {
  it("applies defaults and rejects limit > 100", () => {
    expect(pageLimitSchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(pageLimitSchema.safeParse({ limit: 1000 }).success).toBe(false);
    expect(pageLimitSchema.safeParse({ page: 0 }).success).toBe(false);
  });

  it("computes pagination metadata", () => {
    expect(buildPaginationMeta(1, 20, 134)).toEqual({
      page: 1,
      limit: 20,
      total: 134,
      totalPages: 7,
    });
    expect(buildPaginationMeta(1, 20, 0).totalPages).toBe(0);
  });

  it("encodes and decodes sync cursors", () => {
    const now = new Date("2026-04-18T10:13:13.828Z");
    const encoded = encodeCursor(now, "prod-01001");
    const decoded = decodeCursor(encoded);
    expect(decoded?.id).toBe("prod-01001");
    expect(decoded?.updatedAt.toISOString()).toBe(now.toISOString());
    expect(decodeCursor("not-valid-cursor")).toBeNull();
  });

  it("parses allowed sort fields", () => {
    const allowed = ["createdAt", "name"] as const;
    expect(parseSort(undefined, allowed)).toEqual({
      field: "createdAt",
      direction: "desc",
    });
    expect(parseSort("name", allowed)).toEqual({
      field: "name",
      direction: "asc",
    });
    expect(parseSort("-name", allowed)).toEqual({
      field: "name",
      direction: "desc",
    });
    expect(parseSort("passwordHash", allowed)).toBeNull();
  });
});
