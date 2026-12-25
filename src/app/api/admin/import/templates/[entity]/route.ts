import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { AppError, errorResponse } from "@/lib/errors";
import { generateTemplateBuffer } from "@/server/import-parser";
import type { Entity } from "@/generated/prisma/client";

function parseEntityParam(param: string): Entity {
  switch (param.toLowerCase()) {
    case "product":
    case "products":
      return "PRODUCT";
    case "category":
    case "categories":
      return "CATEGORY";
    case "brand":
    case "brands":
      return "BRAND";
    default:
      throw new AppError(400, "BAD_REQUEST", `Unknown entity "${param}"`);
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ entity: string }> }
) {
  try {
    await requireAdmin();
    const { entity: entityParam } = await context.params;
    const entity = parseEntityParam(entityParam);

    const url = new URL(request.url);
    const formatParam = (url.searchParams.get("format") ?? "json").toLowerCase();
    if (
      formatParam !== "json" &&
      formatParam !== "xlsx" &&
      formatParam !== "csv" &&
      formatParam !== "ndjson"
    ) {
      throw new AppError(
        400,
        "BAD_REQUEST",
        "format must be 'json', 'xlsx', 'csv', or 'ndjson'"
      );
    }

    const { buffer, contentType, fileName } = generateTemplateBuffer(
      entity,
      formatParam
    );

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
