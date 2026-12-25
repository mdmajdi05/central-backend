import crypto from "node:crypto";
import { hash, verify } from "@node-rs/argon2";

// Argon2id parameters (OWASP recommended)
const ARGON2_OPTIONS = {
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
} as const;

let dummyHashPromise: Promise<string> | null = null;

function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hash(
      "dummy-timing-equalizer-password-never-used",
      ARGON2_OPTIONS
    );
  }
  return dummyHashPromise;
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(
  passwordHash: string,
  password: string
): Promise<boolean> {
  try {
    return await verify(passwordHash, password, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}

export async function verifyDummyPassword(password: string): Promise<void> {
  const dummy = await getDummyHash();
  await verifyPassword(dummy, password);
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function generateApiToken(): {
  rawToken: string;
  prefix: string;
  tokenHash: string;
} {
  const secret = crypto.randomBytes(32).toString("base64url");
  const rawToken = `cat_live_${secret}`;
  const prefix = rawToken.slice(0, 16);
  const tokenHash = sha256Hex(rawToken);
  return { rawToken, prefix, tokenHash };
}
