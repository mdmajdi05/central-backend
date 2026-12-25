import { requireAdmin, verifyCsrfOrigin } from "@/lib/auth/session";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import { brandPatchSchema } from "@/schemas/brand";
import { getBrandAdmin, updateBrand } from "@/server/brands";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const brand = await getBrandAdmin(id);
    return jsonResponse({ data: brand });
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
    const parsed = brandPatchSchema.parse(body);
    const brand = await updateBrand(id, parsed);
    return jsonResponse({ data: brand });
  } catch (err) {
    return errorResponse(err);
  }
}
