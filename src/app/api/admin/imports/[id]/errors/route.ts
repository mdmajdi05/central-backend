import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { AppError, errorResponse } from "@/lib/errors";
import { csvCell } from "@/server/import-parser";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const url = new URL(request.url);
    const format = (url.searchParams.get("format") ?? "csv").toLowerCase();
    if (format !== "csv" && format !== "ndjson") {
      throw new AppError(400, "BAD_REQUEST", "format must be 'csv' or 'ndjson'");
    }

    const job = await db.importJob.findUnique({ where: { id } });
    if (!job) {
      throw new AppError(404, "NOT_FOUND", "Import job not found");
    }

    const rejectedRows = await db.importStaging.findMany({
      where: {
        jobId: id,
        error: { not: null },
      },
      orderBy: { rowNumber: "asc" },
      select: {
        rowNumber: true,
        error: true,
        raw: true,
      },
    });

    if (format === "ndjson") {
      const body =
        rejectedRows
          .map((r) =>
            JSON.stringify({
              row: r.rowNumber,
              error: r.error,
              raw: r.raw,
            })
          )
          .join("\n") + (rejectedRows.length > 0 ? "\n" : "");
      return new NextResponse(body, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Content-Disposition": `attachment; filename="import-${id}-errors.ndjson"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    const header = "row,error,raw";
    const lines = [
      header,
      ...rejectedRows.map((r) =>
        [csvCell(r.rowNumber), csvCell(r.error), csvCell(r.raw)].join(",")
      ),
    ];
    return new NextResponse(lines.join("\n") + "\n", {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="import-${id}-errors.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
