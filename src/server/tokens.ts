import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { generateApiToken } from "@/lib/auth/crypto";
import type { CreateTokenInput } from "@/schemas/auth";

export interface TokenSummary {
  id: string;
  name: string;
  prefix: string;
  rateLimitPerMin: number;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

function toTokenSummary(row: {
  id: string;
  name: string;
  prefix: string;
  rateLimitPerMin: number;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
}): TokenSummary {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    rateLimitPerMin: row.rateLimitPerMin,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listApiTokens(): Promise<TokenSummary[]> {
  const rows = await db.apiToken.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      prefix: true,
      rateLimitPerMin: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
      createdAt: true,
    },
  });
  return rows.map(toTokenSummary);
}

export async function createApiToken(
  input: CreateTokenInput
): Promise<{ token: TokenSummary; rawToken: string }> {
  const { rawToken, prefix, tokenHash } = generateApiToken();

  let expiresAt: Date | null = null;
  if (input.expiresAt) {
    expiresAt = new Date(input.expiresAt);
    if (Number.isNaN(expiresAt.getTime())) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid expiry date");
    }
    if (expiresAt.getTime() <= Date.now()) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Expiry date must be in the future"
      );
    }
  }

  const created = await db.apiToken.create({
    data: {
      name: input.name,
      prefix,
      tokenHash,
      rateLimitPerMin: input.rateLimitPerMin,
      expiresAt,
    },
    select: {
      id: true,
      name: true,
      prefix: true,
      rateLimitPerMin: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
      createdAt: true,
    },
  });

  return { token: toTokenSummary(created), rawToken };
}

export async function revokeApiToken(id: string): Promise<TokenSummary> {
  const existing = await db.apiToken.findUnique({ where: { id } });
  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "API token not found");
  }
  const updated = await db.apiToken.update({
    where: { id },
    data: { revokedAt: existing.revokedAt ?? new Date() },
    select: {
      id: true,
      name: true,
      prefix: true,
      rateLimitPerMin: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
      createdAt: true,
    },
  });
  return toTokenSummary(updated);
}
