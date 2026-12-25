import { requireAdmin, verifyCsrfOrigin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import { serializeImportJob } from "@/server/import-jobs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    verifyCsrfOrigin(request);
    await requireAdmin();
    const { id } = await context.params;

    const job = await db.importJob.findUnique({ where: { id } });
    if (!job) {
      throw new AppError(404, "NOT_FOUND", "Import job not found");
    }

    if (
      job.status === "COMPLETED" ||
      job.status === "CANCELLED" ||
      job.status === "FAILED"
    ) {
      return jsonResponse({ data: serializeImportJob(job) });
    }

    if (
      job.status === "UPLOADED" ||
      job.status === "REVIEW" ||
      job.status === "APPLY_QUEUED"
    ) {
      const cancelled = await db.importJob.update({
        where: { id },
        data: {
          status: "CANCELLED",
          cancelRequested: true,
          completedAt: new Date(),
        },
      });
      return jsonResponse({ data: serializeImportJob(cancelled) });
    }

    // During STAGING or APPLYING, request graceful cancel after current batch
    const updated = await db.importJob.update({
      where: { id },
      data: { cancelRequested: true },
    });
    return jsonResponse({ data: serializeImportJob(updated) });
  } catch (err) {
    return errorResponse(err);
  }
}
