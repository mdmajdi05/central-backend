import { requireApiToken } from "@/lib/auth/api-token";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { getBrandPublic } from "@/server/brands";

function getExtraHeaders(err: unknown): Record<string, string> | undefined {
  if (err && typeof err === "object" && "headers" in err) {
    return (err as { headers?: Record<string, string> }).headers;
  }
  return undefined;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ idOrSlug: string }> }
) {
  try {
    const auth = await requireApiToken(request);
    const { idOrSlug } = await context.params;
    const brand = await getBrandPublic(idOrSlug);
    return jsonResponse({ data: brand }, 200, auth.rateLimitHeaders);
  } catch (err) {
    return errorResponse(err, getExtraHeaders(err));
  }
}
