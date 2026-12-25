import { requireAdmin, verifyCsrfOrigin } from "@/lib/auth/session";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import { categoryPatchSchema } from "@/schemas/category";
import { getCategoryAdmin, updateCategory } from "@/server/categories";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const category = await getCategoryAdmin(id);
    return jsonResponse({ data: category });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    verifyCsrfOrigin(request);
    await requireAdmin();
    const { id } = await context.params;

    const body = await request.json().catch(() => {
      throw new AppError(400, "BAD_REQUEST", "Invalid JSON body");
    });
    const parsed = categoryPatchSchema.parse(body);
    const category = await updateCategory(id, parsed);
    return jsonResponse({ data: category });
  } catch (err) {
    return errorResponse(err);
  }
}
