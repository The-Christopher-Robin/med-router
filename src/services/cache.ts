import { Redis } from 'ioredis';
import { getEnv } from '../config/env.js';
import { logger } from '../observability/logger.js';

let client: Redis | null = null;

export function getRedis(): Redis {
    if (client) return client;
    const env = getEnv();
    client = new Redis(env.REDIS_URL, {
        maxRetriesPerRequest: 3,
        enableReadyCheck: true,
        lazyConnect: false,
    });
    client.on('error', (err: unknown) => logger.error({ err }, 'redis error'));
    return client;
}

/**
 * Small read-through cache helper. TTL is in seconds so it maps directly to
 * Redis' EX arg.
 */
export async function cached<T>(
    key: string,
    ttlSeconds: number,
    loader: () => Promise<T>,
): Promise<{ value: T; hit: boolean }> {
    const r = getRedis();
    const raw = await r.get(key);
    if (raw !== null) {
        try {
            return { value: JSON.parse(raw) as T, hit: true };
        } catch {
            // fall through to reload
        }
    }
    const value = await loader();
    await r.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    return { value, hit: false };
}

export async function closeRedis(): Promise<void> {
    if (client) {
        await client.quit().catch(() => { /* already closed */ });
        client = null;
    }
}
