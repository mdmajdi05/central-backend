import { db } from "@/lib/db";

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
  retryAfterSeconds: number;
  used: number;
}

/**
 * Pure sliding-window math so it can be unit tested without a database.
 */
export function computeSlidingWindowUsage(
  currentCount: number,
  previousCount: number,
  elapsedFraction: number,
  limit: number
): { used: number; allowed: boolean; remaining: number } {
  const clampedFraction = Math.min(1, Math.max(0, elapsedFraction));
  const used = currentCount + previousCount * (1 - clampedFraction);
  const allowed = used <= limit;
  const remaining = Math.max(0, Math.floor(limit - used));
  return { used, allowed, remaining };
}

export function getWindowBounds(nowMs: number, windowMs: number) {
  const currentStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const prevStartMs = currentStartMs - windowMs;
  const elapsedFraction = (nowMs - currentStartMs) / windowMs;
  const resetSeconds = Math.max(
    1,
    Math.ceil((currentStartMs + windowMs - nowMs) / 1000)
  );
  return {
    currentStart: new Date(currentStartMs),
    prevStart: new Date(prevStartMs),
    elapsedFraction,
    resetSeconds,
  };
}

/**
 * Atomic PostgreSQL sliding-window rate limiter.
 * Increments the counter for the current window and blends with the previous window.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  nowMs = Date.now()
): Promise<RateLimitResult> {
  const windowMs = windowSeconds * 1000;
  const { currentStart, prevStart, elapsedFraction, resetSeconds } =
    getWindowBounds(nowMs, windowMs);

  const inserted = await db.$queryRaw<Array<{ count: number }>>`
    INSERT INTO rate_limits (key, window_start, count)
    VALUES (${key}, ${currentStart}, 1)
    ON CONFLICT (key, window_start)
    DO UPDATE SET count = rate_limits.count + 1
    RETURNING count
  `;

  const currentCount = Number(inserted[0]?.count ?? 1);

  const prevRow = await db.rateLimit.findUnique({
    where: {
      key_windowStart: {
        key,
        windowStart: prevStart,
      },
    },
    select: { count: true },
  });

  const previousCount = Number(prevRow?.count ?? 0);
  const { used, allowed, remaining } = computeSlidingWindowUsage(
    currentCount,
    previousCount,
    elapsedFraction,
    limit
  );

  return {
    allowed,
    limit,
    remaining,
    resetSeconds,
    retryAfterSeconds: allowed ? 0 : resetSeconds,
    used,
  };
}

/**
 * Peek current usage without incrementing (used for failed login limits so successful logins don't penalize the user).
 */
export async function peekRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  nowMs = Date.now()
): Promise<RateLimitResult> {
  const windowMs = windowSeconds * 1000;
  const { currentStart, prevStart, elapsedFraction, resetSeconds } =
    getWindowBounds(nowMs, windowMs);

  const [currRow, prevRow] = await Promise.all([
    db.rateLimit.findUnique({
      where: { key_windowStart: { key, windowStart: currentStart } },
      select: { count: true },
    }),
    db.rateLimit.findUnique({
      where: { key_windowStart: { key, windowStart: prevStart } },
      select: { count: true },
    }),
  ]);

  const currentCount = Number(currRow?.count ?? 0);
  const previousCount = Number(prevRow?.count ?? 0);
  const { used, allowed, remaining } = computeSlidingWindowUsage(
    currentCount,
    previousCount,
    elapsedFraction,
    limit
  );

  // If peeking before an attempt, disallow once used >= limit
  const canProceed = used < limit;

  return {
    allowed: canProceed && allowed,
    limit,
    remaining,
    resetSeconds,
    retryAfterSeconds: canProceed ? 0 : resetSeconds,
    used,
  };
}

export async function recordRateLimitHit(
  key: string,
  windowSeconds: number,
  nowMs = Date.now()
): Promise<void> {
  const windowMs = windowSeconds * 1000;
  const { currentStart } = getWindowBounds(nowMs, windowMs);
  await db.$executeRaw`
    INSERT INTO rate_limits (key, window_start, count)
    VALUES (${key}, ${currentStart}, 1)
    ON CONFLICT (key, window_start)
    DO UPDATE SET count = rate_limits.count + 1
  `;
}

export function buildRateLimitHeaders(result: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    "RateLimit-Limit": String(result.limit),
    "RateLimit-Remaining": String(result.remaining),
    "RateLimit-Reset": String(result.resetSeconds),
  };
  if (!result.allowed) {
    headers["Retry-After"] = String(Math.max(1, result.retryAfterSeconds));
  }
  return headers;
}

export async function pruneOldRateLimits(olderThanMinutes = 60): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
  const result = await db.rateLimit.deleteMany({
    where: { windowStart: { lt: cutoff } },
  });
  return result.count;
}
