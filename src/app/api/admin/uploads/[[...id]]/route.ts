import { requireAdmin, verifyCsrfOrigin } from "@/lib/auth/session";
import { errorResponse } from "@/lib/errors";
import { getTusServer } from "@/server/tus-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleTus(request: Request, isMutating: boolean) {
  try {
    if (isMutating) {
      verifyCsrfOrigin(request);
    }
    await requireAdmin();
    const server = getTusServer();
    return await server.handleWeb(request);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function GET(request: Request) {
  return handleTus(request, false);
}

export async function HEAD(request: Request) {
  return handleTus(request, false);
}

export async function OPTIONS(request: Request) {
  return handleTus(request, false);
}

export async function POST(request: Request) {
  return handleTus(request, true);
}

export async function PATCH(request: Request) {
  return handleTus(request, true);
}

export async function DELETE(request: Request) {
  return handleTus(request, true);
}
