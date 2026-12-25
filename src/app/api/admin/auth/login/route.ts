import { db } from "@/lib/db";
import {
  verifyDummyPassword,
  verifyPassword,
} from "@/lib/auth/crypto";
import {
  createAdminSession,
  setSessionCookie,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import {
  AppError,
  errorResponse,
  getClientIp,
  jsonResponse,
} from "@/lib/errors";
import {
  buildRateLimitHeaders,
  peekRateLimit,
  recordRateLimitHit,
} from "@/lib/rate-limit";
import { loginSchema } from "@/schemas/auth";

const LOGIN_LIMIT = 5;
const LOGIN_WINDOW_SECONDS = 15 * 60;

export async function POST(request: Request) {
  try {
    verifyCsrfOrigin(request);

    const ip = getClientIp(request.headers);
    const rateKey = `login:${ip}`;
    const rl = await peekRateLimit(rateKey, LOGIN_LIMIT, LOGIN_WINDOW_SECONDS);
    if (!rl.allowed) {
      return errorResponse(
        new AppError(
          429,
          "RATE_LIMITED",
          "Too many failed login attempts. Please try again later."
        ),
        buildRateLimitHeaders(rl)
      );
    }

    const body = await request.json().catch(() => {
      throw new AppError(400, "BAD_REQUEST", "Invalid JSON body");
    });
    const parsed = loginSchema.parse(body);

    const admin = await db.admin.findUnique({
      where: { email: parsed.email },
      select: { id: true, email: true, passwordHash: true },
    });

    if (!admin) {
      await verifyDummyPassword(parsed.password);
      await recordRateLimitHit(rateKey, LOGIN_WINDOW_SECONDS);
      throw new AppError(401, "UNAUTHORIZED", "Invalid email or password");
    }

    const valid = await verifyPassword(admin.passwordHash, parsed.password);
    if (!valid) {
      await recordRateLimitHit(rateKey, LOGIN_WINDOW_SECONDS);
      throw new AppError(401, "UNAUTHORIZED", "Invalid email or password");
    }

    const { rawToken, expiresAt } = await createAdminSession(admin.id);
    await setSessionCookie(rawToken, expiresAt);

    return jsonResponse({ ok: true, email: admin.email });
  } catch (err) {
    return errorResponse(err);
  }
}
