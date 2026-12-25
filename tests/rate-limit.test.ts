import { describe, expect, it } from "vitest";
import { computeSlidingWindowUsage, getWindowBounds } from "@/lib/rate-limit";

describe("sliding window rate limit math", () => {
  it("computes weighted previous window usage accurately", () => {
    const half = computeSlidingWindowUsage(50, 100, 0.5, 120);
    expect(half.used).toBe(100);
    expect(half.allowed).toBe(true);
    expect(half.remaining).toBe(20);

    const over = computeSlidingWindowUsage(80, 100, 0.5, 120);
    expect(over.used).toBe(130);
    expect(over.allowed).toBe(false);
    expect(over.remaining).toBe(0);
  });

  it("clamps elapsed fraction between 0 and 1", () => {
    expect(computeSlidingWindowUsage(10, 100, 1.5, 120).used).toBe(10);
    expect(computeSlidingWindowUsage(10, 100, -0.5, 120).used).toBe(110);
  });

  it("computes aligned window bounds", () => {
    const now = 60_000 * 10 + 15_000;
    const b = getWindowBounds(now, 60_000);
    expect(b.currentStart.getTime()).toBe(60_000 * 10);
    expect(b.prevStart.getTime()).toBe(60_000 * 9);
    expect(b.elapsedFraction).toBeCloseTo(0.25, 5);
    expect(b.resetSeconds).toBe(45);
  });
});
