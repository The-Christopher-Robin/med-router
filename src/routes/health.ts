import type { FastifyInstance } from 'fastify';
import { getRedis } from '../services/cache.js';
import { getPool } from '../services/db.js';
import { snapshot } from '../observability/metrics.js';
import { size as promptCacheSize } from '../agent/promptCache.js';

export async function registerHealthRoutes(app: FastifyInstance): Promise<void> {
    app.get('/healthz', async () => ({ status: 'ok' }));

    app.get('/readyz', async (_req, reply) => {
        const checks: Record<string, string> = {};
        try {
            await getPool().query('SELECT 1');
            checks.postgres = 'ok';
        } catch (err) {
            checks.postgres = `fail: ${(err as Error).message}`;
        }
        try {
            const pong = await getRedis().ping();
            checks.redis = pong === 'PONG' ? 'ok' : 'degraded';
        } catch (err) {
            checks.redis = `fail: ${(err as Error).message}`;
        }
        const allOk = Object.values(checks).every(v => v === 'ok');
        return reply.code(allOk ? 200 : 503).send({ status: allOk ? 'ready' : 'degraded', checks });
    });

    app.get('/metrics', async () => ({
        ...snapshot(),
        promptCache: { size: promptCacheSize() },
    }));
}
