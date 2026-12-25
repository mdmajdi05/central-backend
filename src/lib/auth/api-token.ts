import { db } from "@/lib/db";
import { AppError, getClientIp } from "@/lib/errors";
import {
  buildRateLimitHeaders,
  checkRateLimit,
  type RateLimitResult,
} from "@/lib/rate-limit";
import { sha256Hex } from "./crypto";

export interface AuthenticatedApiToken {
  id: string;
  name: string;
  prefix: string;
  rateLimitPerMin: number;
  rateLimit: RateLimitResult;
  rateLimitHeaders: Record<string, string>;
}

const BAD_TOKEN_LIMIT_PER_MIN = 30;
const LAST_USED_UPDATE_INTERVAL_MS = 60_000;

/**
 * Guard for /api/v1/* route handlers.
 * Order:
 * 1. Read Authorization: Bearer <token> header (never query string).
 * 2. Look up token by SHA-256 hash, check revoked/expired. On invalid token, apply badtoken:{ip} limit (30/min).
 * 3. Apply per-token sliding-window rate limit (token:{id}).
 * 4. Update lastUsedAt at most once per minute.
 */
export async function requireApiToken(
  request: Request
): Promise<AuthenticatedApiToken> {
  const ip = getClientIp(request.headers);
  const authHeader = request.headers.get("authorization");

  const rejectInvalid = async (): Promise<never> => {
    const rl = await checkRateLimit(
      `badtoken:${ip}`,
      BAD_TOKEN_LIMIT_PER_MIN,
      60
    );
    if (!rl.allowed) {
      throw new AppError(429, "RATE_LIMITED", "Too many invalid token attempts");
    }
    throw new AppError(401, "UNAUTHORIZED", "Invalid or missing API token");
  };

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    await rejectInvalid();
  }

  const rawToken = authHeader!.slice("Bearer ".length).trim();
  if (!rawToken || !rawToken.startsWith("cat_live_")) {
    await rejectInvalid();
  }

  const tokenHash = sha256Hex(rawToken);
  const token = await db.apiToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      name: true,
      prefix: true,
      rateLimitPerMin: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
    },
  });

  if (!token) {
    await rejectInvalid();
  }

  if (token!.revokedAt) {
    throw new AppError(401, "UNAUTHORIZED", "API token has been revoked");
  }

  if (token!.expiresAt && token!.expiresAt.getTime() <= Date.now()) {
    throw new AppError(401, "UNAUTHORIZED", "API token has expired");
  }

  const rateLimit = await checkRateLimit(
    `token:${token!.id}`,
    token!.rateLimitPerMin,
    60
  );
  const rateLimitHeaders = buildRateLimitHeaders(rateLimit);

  if (!rateLimit.allowed) {
    const err = new AppError(
      429,
      "RATE_LIMITED",
      "Rate limit exceeded. Please retry later."
    );
    throw Object.assign(err, { headers: rateLimitHeaders });
  }

  const now = Date.now();
  if (
    !token!.lastUsedAt ||
    now - token!.lastUsedAt.getTime() >= LAST_USED_UPDATE_INTERVAL_MS
  ) {
    // Non-blocking best-effort update; never fail a read because of lastUsedAt
    db.apiToken
      .update({
        where: { id: token!.id },
        data: { lastUsedAt: new Date(now) },
      })
      .catch(() => {});
  }

  return {
    id: token!.id,
    name: token!.name,
    prefix: token!.prefix,
    rateLimitPerMin: token!.rateLimitPerMin,
    rateLimit,
    rateLimitHeaders,
  };
}
