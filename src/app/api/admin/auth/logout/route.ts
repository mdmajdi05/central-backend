import { cookies } from "next/headers";
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  deleteSessionByRawToken,
  requireAdmin,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import { errorResponse, jsonResponse } from "@/lib/errors";

export async function POST(request: Request) {
  try {
    verifyCsrfOrigin(request);
    await requireAdmin();

    const cookieStore = await cookies();
    const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (rawToken) {
      await deleteSessionByRawToken(rawToken);
    }
    await clearSessionCookie();

    return jsonResponse({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
