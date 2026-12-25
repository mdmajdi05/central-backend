import { requireAdmin } from "@/lib/auth/session";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { pageLimitSchema } from "@/lib/pagination";
import { statusSchema } from "@/schemas/common";
import { listProducts } from "@/server/products";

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

    const result = await listProducts({
      page,
      limit,
      sort: sp.get("sort") ?? undefined,
      q: sp.get("q") ?? undefined,
      status,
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
      publicOnly: false,
    });

    return jsonResponse(result);
  } catch (err) {
    return errorResponse(err);
  }
}
