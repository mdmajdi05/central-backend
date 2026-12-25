import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import { serializeImportJob } from "@/server/import-jobs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const job = await db.importJob.findUnique({ where: { id } });
    if (!job) {
      throw new AppError(404, "NOT_FOUND", "Import job not found");
    }
    return jsonResponse({ data: serializeImportJob(job) });
  } catch (err) {
    return errorResponse(err);
  }
}
