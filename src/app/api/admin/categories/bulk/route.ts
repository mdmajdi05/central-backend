import { requireAdmin, verifyCsrfOrigin } from "@/lib/auth/session";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import { bulkActionSchema } from "@/schemas/common";
import { bulkCategories } from "@/server/categories";

export async function POST(request: Request) {
  try {
    verifyCsrfOrigin(request);
    await requireAdmin();
    const body = await request.json().catch(() => {
      throw new AppError(400, "BAD_REQUEST", "Invalid JSON body");
    });
    const parsed = bulkActionSchema.parse(body);
    const result = await bulkCategories(parsed);
    return jsonResponse(result);
  } catch (err) {
    return errorResponse(err);
  }
}
