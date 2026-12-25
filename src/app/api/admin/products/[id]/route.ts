import { requireAdmin, verifyCsrfOrigin } from "@/lib/auth/session";
import { AppError, errorResponse, jsonResponse } from "@/lib/errors";
import { productPatchSchema } from "@/schemas/product";
import { getProductAdmin, updateProduct } from "@/server/products";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const product = await getProductAdmin(id);
    return jsonResponse({ data: product });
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
    const parsed = productPatchSchema.parse(body);
    const product = await updateProduct(id, parsed);
    return jsonResponse({ data: product });
  } catch (err) {
    return errorResponse(err);
  }
}
