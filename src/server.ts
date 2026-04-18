import Fastify, { type FastifyInstance } from 'fastify';
import { getEnv } from './config/env.js';
import { registerErrorHandler } from './middleware/errorHandler.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerIngestRoutes } from './routes/ingest.js';
import { registerStreamRoutes } from './routes/stream.js';
import { closePool } from './services/db.js';
import { closeRedis } from './services/cache.js';

export async function buildServer(): Promise<FastifyInstance> {
    const env = getEnv();
    const app = Fastify({
        logger: {
            level: env.LOG_LEVEL,
            ...(env.NODE_ENV === 'development'
                ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
                : {}),
            redact: {
                paths: [
                    'req.headers.authorization',
                    'req.headers["x-api-key"]',
                    'payload.patient',
                    'payload.patient.*',
                ],
                remove: true,
            },
        },
        bodyLimit: 256 * 1024, // clinical payloads stay small; cap to kill abuse early
        trustProxy: true,
        disableRequestLogging: env.NODE_ENV === 'test',
        genReqId: () => cryptoRandomId(),
    });

    registerErrorHandler(app);
    await registerStreamRoutes(app);
    await registerHealthRoutes(app);
    await registerIngestRoutes(app);

    return app;
}

export async function gracefulShutdown(app: FastifyInstance): Promise<void> {
    try {
        await app.close();
    } finally {
        await closeRedis();
        await closePool();
    }
}

function cryptoRandomId(): string {
    // 12 bytes of hex is plenty for request correlation.
    return Array.from({ length: 12 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('');
}
