import { requireAdmin } from "@/lib/auth/session";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { pageLimitSchema } from "@/lib/pagination";
import { statusSchema } from "@/schemas/common";
import { listBrands } from "@/server/brands";

export async function GET(request: Request) {
  try {
    await requireAdmin();
    const url = new URL(request.url);
    const sp = url.searchParams;

    const { page, limit } = pageLimitSchema.parse({
      page: sp.get("page") ?? undefined,
      limit: sp.get("limit") ?? undefined,
    });

    const statusParam = sp.get("status");
    const status = statusParam ? statusSchema.parse(statusParam.toUpperCase()) : undefined;

    const result = await listBrands({
      page,
      limit,
      sort: sp.get("sort") ?? undefined,
      q: sp.get("q") ?? undefined,
      status,
      publicOnly: false,
    });

    return jsonResponse(result);
  } catch (err) {
    return errorResponse(err);
  }
}
