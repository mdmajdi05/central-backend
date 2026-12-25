import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { errorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const rows = await db.category.findMany({
      orderBy: [{ name: "asc" }, { slug: "asc" }],
      select: { name: true, slug: true },
    });

    const js = `// Exported by Catalog Admin on ${new Date().toISOString()}\nexport const categories = ${JSON.stringify(rows, null, 2)};\n\nexport default categories;\n`;

    return new NextResponse(js, {
      status: 200,
      headers: {
        "Content-Type": "application/javascript; charset=utf-8",
        "Content-Disposition": 'attachment; filename="categories.js"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
