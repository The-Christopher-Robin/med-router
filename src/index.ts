import { buildServer, gracefulShutdown } from './server.js';
import { getEnv } from './config/env.js';
import { logger } from './observability/logger.js';

async function main() {
    const env = getEnv();
    const app = await buildServer();

    const shutdown = async (signal: string) => {
        logger.info({ signal }, 'shutdown signal received');
        await gracefulShutdown(app);
        process.exit(0);
    };
    process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
    process.on('SIGINT',  () => { void shutdown('SIGINT'); });

    try {
        await app.listen({ port: env.PORT, host: env.HOST });
        logger.info({ port: env.PORT }, 'med-router listening');
    } catch (err) {
        logger.error({ err }, 'failed to start');
        process.exit(1);
    }
}

void main();
