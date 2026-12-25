import { requireApiToken } from "@/lib/auth/api-token";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { pageLimitSchema } from "@/lib/pagination";
import { listCategories } from "@/server/categories";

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

    const { page, limit } = pageLimitSchema.parse({
      page: sp.get("page") ?? undefined,
      limit: sp.get("limit") ?? undefined,
    });

    const result = await listCategories({
      page,
      limit,
      sort: sp.get("sort") ?? undefined,
      q: sp.get("q") ?? undefined,
      industry: sp.get("industry") ?? undefined,
      fsc: sp.get("fsc") ?? undefined,
      publicOnly: true,
    });

    return jsonResponse(result, 200, auth.rateLimitHeaders);
  } catch (err) {
    return errorResponse(err, getExtraHeaders(err));
  }
}
