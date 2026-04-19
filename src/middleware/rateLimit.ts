import type { FastifyRequest, FastifyReply } from 'fastify';
import { getRedis } from '../services/cache.js';
import { getEnv } from '../config/env.js';

/**
 * Per-tenant token-bucket-ish rate limit backed by Redis INCR + EXPIRE. One
 * bucket per (tenant, fixed window). Cheap, distributed, and good enough for
 * the traffic shape we're targeting; under very high burstiness we'd swap in
 * a sliding log.
 */
export async function perTenantRateLimit(
    req: FastifyRequest,
    reply: FastifyReply,
): Promise<void> {
    const tenant = req.tenant?.id;
    if (!tenant) return; // auth middleware will handle this path

    const env = getEnv();
    const redis = getRedis();

    const windowSec = Math.ceil(env.RATE_LIMIT_WINDOW_MS / 1000);
    const now = Date.now();
    const bucket = Math.floor(now / env.RATE_LIMIT_WINDOW_MS);
    const key = `rl:${tenant}:${bucket}`;

    // Pipeline INCR + EXPIRE so we only pay one RTT. EXPIRE on every call is
    // cheap on Redis and saves us from a race where the first INCR's process
    // dies before the TTL is set, pinning the key forever.
    const [[, countRaw]] = (await redis
        .multi()
        .incr(key)
        .expire(key, windowSec + 1)
        .exec()) as [[Error | null, number], [Error | null, number]];
    const count = Number(countRaw);

    const remaining = Math.max(0, env.RATE_LIMIT_MAX - count);
    void reply.header('x-ratelimit-limit', String(env.RATE_LIMIT_MAX));
    void reply.header('x-ratelimit-remaining', String(remaining));
    void reply.header('x-ratelimit-reset', String(Math.ceil((bucket + 1) * env.RATE_LIMIT_WINDOW_MS / 1000)));

    if (count > env.RATE_LIMIT_MAX) {
        await reply.code(429).send({ error: 'rate_limited', tenant, retryAfterSec: windowSec });
    }
}
