import { requireApiToken } from "@/lib/auth/api-token";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { syncQuerySchema } from "@/lib/pagination";
import { getCategoryChanges } from "@/server/categories";

function getExtraHeaders(err: unknown): Record<string, string> | undefined {
  if (err && typeof err === "object" && "headers" in err) {
    return (err as { headers?: Record<string, string> }).headers;
  }
  return undefined;
}

export async function GET(request: Request) {
  try {
    const auth = await requireApiToken(request);
    const url = new URL(request.url);
    const sp = url.searchParams;
    const { cursor, limit } = syncQuerySchema.parse({
      cursor: sp.get("cursor") ?? undefined,
      limit: sp.get("limit") ?? undefined,
    });
    const result = await getCategoryChanges(cursor, limit);
    return jsonResponse(result, 200, auth.rateLimitHeaders);
  } catch (err) {
    return errorResponse(err, getExtraHeaders(err));
  }
}
