import { requireApiToken } from "@/lib/auth/api-token";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { pageLimitSchema } from "@/lib/pagination";
import { listProducts } from "@/server/products";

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

    const result = await listProducts({
      page,
      limit,
      sort: sp.get("sort") ?? undefined,
      q: sp.get("q") ?? undefined,
      category: sp.get("category") ?? undefined,
      brand: sp.get("brand") ?? undefined,
      partNumber: sp.get("partNumber") ?? undefined,
      nsn: sp.get("nsn") ?? undefined,
      cage: sp.get("cage") ?? undefined,
      fsg: sp.get("fsg") ?? undefined,
      fsc: sp.get("fsc") ?? undefined,
      typeSlug: sp.get("typeSlug") ?? undefined,
      condition: sp.get("condition") ?? undefined,
      stockStatus: sp.get("stockStatus") ?? undefined,
      crossReference: sp.get("crossReference") ?? undefined,
      publicOnly: true,
    });

    return jsonResponse(result, 200, auth.rateLimitHeaders);
  } catch (err) {
    return errorResponse(err, getExtraHeaders(err));
  }
}
