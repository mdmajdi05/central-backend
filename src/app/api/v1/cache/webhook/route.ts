import { timingSafeEqual, createHmac } from "node:crypto";
import { getEnv } from "@/lib/env";
import { errorResponse, jsonResponse } from "@/lib/errors";
import { redisDeleteByPrefix } from "@/lib/redis";
import { requireApiToken } from "@/lib/auth/api-token";

function validSignature(rawBody: string, signature: string | null, secret: string): boolean {
    if (!signature?.startsWith("sha256=")) return false;
    const actual = createHmac("sha256", secret).update(rawBody).digest("hex");
    const supplied = signature.slice(7);
    const a = Buffer.from(actual);
    const b = Buffer.from(supplied);
    return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
    try {
        await requireApiToken(request);
        const env = getEnv();
        if (!env.CACHE_WEBHOOK_SECRET) {
            return errorResponse(new Error("CACHE_WEBHOOK_SECRET is not configured"));
        }

        const url = new URL(request.url);
        const entity = url.searchParams.get("entity") as "products" | "brands" | "categories" | null;
        if (!entity || !["products", "brands", "categories"].includes(entity)) {
            return jsonResponse({ error: { code: "BAD_REQUEST", message: "Valid entity is required" } }, 400);
        }

        const signature = request.headers.get("x-webhook-signature");
        if (!validSignature(`entity=${entity}`, signature, env.CACHE_WEBHOOK_SECRET)) {
            return jsonResponse({ error: { code: "UNAUTHORIZED", message: "Invalid webhook signature" } }, 401);
        }

        await redisDeleteByPrefix(`catalog:${entity}:`);
        return jsonResponse({ data: { entity, synced: true } });
    } catch (err) {
        return errorResponse(err);
    }
}
