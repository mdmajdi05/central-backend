import { requireAdmin, verifyCsrfOrigin } from "@/lib/auth/session";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { revokeApiToken } from "@/server/tokens";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    verifyCsrfOrigin(request);
    await requireAdmin();
    const { id } = await context.params;
    const token = await revokeApiToken(id);
    return jsonResponse({ data: token });
  } catch (err) {
    return errorResponse(err);
  }
}
