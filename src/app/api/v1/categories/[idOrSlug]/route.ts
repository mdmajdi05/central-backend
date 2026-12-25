import { requireApiToken } from "@/lib/auth/api-token";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { getCategoryPublic } from "@/server/categories";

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
    const category = await getCategoryPublic(idOrSlug);
    return jsonResponse({ data: category }, 200, auth.rateLimitHeaders);
  } catch (err) {
    return errorResponse(err, getExtraHeaders(err));
  }
}
