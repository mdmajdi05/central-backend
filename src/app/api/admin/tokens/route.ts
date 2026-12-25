import { requireAdmin, verifyCsrfOrigin } from "@/lib/auth/session";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import { createTokenSchema } from "@/schemas/auth";
import { createApiToken, listApiTokens } from "@/server/tokens";

export async function GET() {
  try {
    await requireAdmin();
    const data = await listApiTokens();
    return jsonResponse({ data });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    verifyCsrfOrigin(request);
    await requireAdmin();
    const body = await request.json().catch(() => {
      throw new AppError(400, "BAD_REQUEST", "Invalid JSON body");
    });
    const parsed = createTokenSchema.parse(body);
    const { token, rawToken } = await createApiToken(parsed);
    return jsonResponse({ data: token, rawToken }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
