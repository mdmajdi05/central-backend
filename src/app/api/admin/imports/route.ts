import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { buildPaginationMeta, pageLimitSchema } from "@/lib/pagination";
import { serializeImportJob } from "@/server/import-jobs";

export async function GET(request: Request) {
  try {
    await requireAdmin();
    const url = new URL(request.url);
    const sp = url.searchParams;
    const { page, limit } = pageLimitSchema.parse({
      page: sp.get("page") ?? undefined,
      limit: sp.get("limit") ?? undefined,
    });

    const [total, rows] = await Promise.all([
      db.importJob.count(),
      db.importJob.findMany({
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return jsonResponse({
      data: rows.map(serializeImportJob),
      pagination: buildPaginationMeta(page, limit, total),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
