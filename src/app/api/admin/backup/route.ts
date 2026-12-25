import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, verifyCsrfOrigin } from "@/lib/auth/session";
import { errorResponse, jsonResponse } from "@/lib/errors";
import {
  generateSqlBackup,
  getLatestInternalBackup,
  saveInternalBackup,
} from "@/server/backup";

const backupRequestSchema = z.object({
  target: z.enum(["download", "internal"]).default("download"),
});

export async function GET() {
  try {
    await requireAdmin();
    const latest = await getLatestInternalBackup();
    return jsonResponse({ data: latest });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    verifyCsrfOrigin(request);
    await requireAdmin();

    const body = await request.json().catch(() => ({}));
    const { target } = backupRequestSchema.parse(body);

    if (target === "internal") {
      const info = await saveInternalBackup();
      return jsonResponse({ data: info });
    }

    const { fileName, sql } = await generateSqlBackup();
    return new NextResponse(sql, {
      status: 200,
      headers: {
        "Content-Type": "application/sql; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
