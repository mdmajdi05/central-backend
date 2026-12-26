import { redisDeleteByPrefix, redisGet, redisSet } from "@/lib/redis";
import { getEnv } from "@/lib/env";
import { createHmac } from "node:crypto";

export function cacheKey(entity: "products" | "brands" | "categories", scope: string) {
    return `catalog:${entity}:${scope}`;
}

export async function readCache<T>(entity: "products" | "brands" | "categories", scope: string) {
    return redisGet<T>(cacheKey(entity, scope));
}

export async function writeCache<T>(entity: "products" | "brands" | "categories", scope: string, value: T) {
    await redisSet(cacheKey(entity, scope), value);
}

export async function invalidateEntity(entity: "products" | "brands" | "categories") {
    await redisDeleteByPrefix(cacheKey(entity, ""));

    const env = getEnv();
    if (!env.CACHE_WEBHOOK_URL) return;

    const body = `entity=${entity}`;
    const headers: Record<string, string> = {};
    if (env.CACHE_WEBHOOK_SECRET) {
        headers["X-Webhook-Signature"] = `sha256=${createHmac("sha256", env.CACHE_WEBHOOK_SECRET).update(body).digest("hex")}`;
    }

    const webhookUrl = new URL(env.CACHE_WEBHOOK_URL);
    webhookUrl.searchParams.set("entity", entity);
    fetch(webhookUrl.toString(), { method: "GET", headers }).catch((error) => {
        console.warn(JSON.stringify({ level: "warn", event: "cache_webhook_failed", entity, message: String(error) }));
    });
}
