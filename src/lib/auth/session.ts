import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getEnv, getNormalizedAppOrigin } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { generateSessionToken, sha256Hex } from "./crypto";

export const SESSION_COOKIE_NAME =
  process.env.NODE_ENV === "production" ? "__Host-session" : "session";

export interface AuthenticatedAdmin {
  id: string;
  email: string;
  sessionId: string;
}

export async function createAdminSession(adminId: string): Promise<{
  rawToken: string;
  expiresAt: Date;
}> {
  const env = getEnv();
  const rawToken = generateSessionToken();
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(
    Date.now() + env.SESSION_TTL_HOURS * 60 * 60 * 1000
  );

  await db.session.create({
    data: {
      adminId,
      tokenHash,
      expiresAt,
    },
  });

  return { rawToken, expiresAt };
}

export async function setSessionCookie(
  rawToken: string,
  expiresAt: Date
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 0,
  });
}

export async function deleteSessionByRawToken(rawToken: string): Promise<void> {
  const tokenHash = sha256Hex(rawToken);
  await db.session.deleteMany({
    where: { tokenHash },
  });
}

export async function getAdminFromSessionCookie(): Promise<AuthenticatedAdmin | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const tokenHash = sha256Hex(rawToken);
  const session = await db.session.findUnique({
    where: { tokenHash },
    include: {
      admin: {
        select: { id: true, email: true },
      },
    },
  });

  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await db.session.deleteMany({ where: { id: session.id } });
    return null;
  }

  return {
    id: session.admin.id,
    email: session.admin.email,
    sessionId: session.id,
  };
}

/**
 * Guard for /api/admin/* route handlers.
 * Throws AppError(401) if no valid admin session cookie is present.
 * Note: Bearer API tokens do NOT grant access here.
 */
export async function requireAdmin(): Promise<AuthenticatedAdmin> {
  const admin = await getAdminFromSessionCookie();
  if (!admin) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication required");
  }
  return admin;
}

/**
 * Guard for protected Server Component pages.
 * Redirects unauthenticated visitors to /login.
 */
export async function requireAdminPage(): Promise<AuthenticatedAdmin> {
  const admin = await getAdminFromSessionCookie();
  if (!admin) {
    redirect("/login");
  }
  return admin;
}

/**
 * CSRF protection for mutating /api/admin/* requests (POST, PATCH, DELETE).
 * Verifies that the Origin header equals APP_URL's origin.
 */
export function verifyCsrfOrigin(request: Request): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return;
  }

  const originHeader = request.headers.get("origin");
  if (!originHeader) {
    throw new AppError(403, "FORBIDDEN", "Missing Origin header");
  }

  let expectedOrigin: string;
  try {
    expectedOrigin = getNormalizedAppOrigin();
  } catch {
    throw new AppError(500, "INTERNAL_ERROR", "Server configuration error");
  }

  let requestOrigin: string;
  try {
    requestOrigin = new URL(originHeader).origin;
  } catch {
    throw new AppError(403, "FORBIDDEN", "Invalid Origin header");
  }

  if (requestOrigin !== expectedOrigin) {
    throw new AppError(403, "FORBIDDEN", "Cross-origin request rejected");
  }
}
