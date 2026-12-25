import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

function walkRoutes(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkRoutes(full));
    } else if (entry === "route.ts") {
      out.push(full);
    }
  }
  return out;
}

describe("route handler authentication audit", () => {
  const apiRoot = join(process.cwd(), "src", "app", "api");
  const routes = walkRoutes(apiRoot);

  it("finds all API routes", () => {
    expect(routes.length).toBeGreaterThanOrEqual(15);
  });

  it("every non-public route calls requireAdmin() or requireApiToken()", () => {
    const publicRoutes = new Set([
      "health/route.ts",
      "admin/auth/login/route.ts",
    ]);

    for (const file of routes) {
      const rel = relative(apiRoot, file).replace(/\\/g, "/");
      if (publicRoutes.has(rel)) continue;

      const content = readFileSync(file, "utf8");
      if (rel.startsWith("admin/")) {
        expect(
          content.includes("requireAdmin("),
          `${rel} must call requireAdmin()`
        ).toBe(true);
        if (/export\s+async\s+function\s+(POST|PATCH|DELETE)\b/.test(content)) {
          expect(
            content.includes("verifyCsrfOrigin("),
            `${rel} mutating handler must call verifyCsrfOrigin()`
          ).toBe(true);
        }
      } else if (rel.startsWith("v1/")) {
        expect(
          content.includes("requireApiToken("),
          `${rel} must call requireApiToken()`
        ).toBe(true);
        expect(
          /export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)\b/.test(content),
          `${rel} external v1 API must be GET-only`
        ).toBe(false);
      }
    }
  });
});
