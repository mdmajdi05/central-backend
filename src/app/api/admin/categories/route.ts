import { requireAdmin } from "@/lib/auth/session";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { pageLimitSchema } from "@/lib/pagination";
import { statusSchema } from "@/schemas/common";
import { listCategories } from "@/server/categories";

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
    const status = statusParam
      ? statusSchema.parse(statusParam.toUpperCase())
      : undefined;

    const result = await listCategories({
      page,
      limit,
      sort: sp.get("sort") ?? undefined,
      q: sp.get("q") ?? undefined,
      status,
      industry: sp.get("industry") ?? undefined,
      fsc: sp.get("fsc") ?? undefined,
      publicOnly: false,
    });

    return jsonResponse(result);
  } catch (err) {
    return errorResponse(err);
  }
}
