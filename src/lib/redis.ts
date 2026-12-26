import Redis from "ioredis";
import { getEnv } from "@/lib/env";

let redis: Redis | null = null;

export function getRedis(): Redis | null {
    const url = getEnv().REDIS_URL;
    if (!url) return null;
    if (!redis) {
        redis = new Redis(url, {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
            connectTimeout: 2000,
            retryStrategy: () => null,
        });
        redis.on("error", (error) => {
            console.warn(
                JSON.stringify({
                    level: "warn",
                    event: "redis_error",
                    message: error instanceof Error ? error.message : "Redis unavailable",
                })
            );
        });
    }
    return redis;
}

export async function redisGet<T>(key: string): Promise<T | null> {
    const client = getRedis();
    if (!client) return null;
    try {
        await client.connect().catch(() => undefined);
        if (client.status !== "ready") return null;
        const value = await client.get(key);
        return value ? (JSON.parse(value) as T) : null;
    } catch {
        return null;
    }
}

export async function redisSet(
    key: string,
    value: unknown,
    ttlSeconds = 300
): Promise<void> {
    const client = getRedis();
    if (!client) return;
    try {
        await client.connect().catch(() => undefined);
        if (client.status === "ready") {
            await client.set(key, JSON.stringify(value), "EX", ttlSeconds);
        }
    } catch {
        // Redis is an optional cache; database remains authoritative.
    }
}

export async function redisDeleteByPrefix(prefix: string): Promise<void> {
    const client = getRedis();
    if (!client) return;
    try {
        await client.connect().catch(() => undefined);
        if (client.status !== "ready") return;

        let cursor = "0";
        do {
            const [nextCursor, keys] = await client.scan(
                cursor,
                "MATCH",
                `${prefix}*`,
                "COUNT",
                100
            );
            cursor = nextCursor;
            if (keys.length > 0) await client.del(...keys);
        } while (cursor !== "0");
    } catch {
        // Cache invalidation must never fail the database mutation.
    }
}
