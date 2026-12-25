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

    // Confirming twice has no extra effect
    if (
      job.status === "APPLY_QUEUED" ||
      job.status === "APPLYING" ||
      job.status === "COMPLETED"
    ) {
      return jsonResponse({ data: serializeImportJob(job) });
    }

    if (job.status !== "REVIEW") {
      throw new AppError(
        409,
        "CONFLICT",
        `Cannot confirm job in status ${job.status}`
      );
    }

    const updated = await db.importJob.updateMany({
      where: { id, status: "REVIEW" },
      data: { status: "APPLY_QUEUED", attempts: 0, lastError: null },
    });

    const fresh = await db.importJob.findUniqueOrThrow({ where: { id } });
    void updated;
    return jsonResponse({ data: serializeImportJob(fresh) });
  } catch (err) {
    return errorResponse(err);
  }
}
