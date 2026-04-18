import pg, { type Pool } from 'pg';
import { getEnv } from '../config/env.js';
import { logger } from '../observability/logger.js';

let pool: Pool | null = null;

export function getPool(): Pool {
    if (pool) return pool;
    const env = getEnv();
    pool = new pg.Pool({
        connectionString: env.DATABASE_URL,
        min: env.PG_POOL_MIN,
        max: env.PG_POOL_MAX,
        idleTimeoutMillis: env.PG_IDLE_TIMEOUT_MS,
        // 2s statement timeout is aggressive but keeps a bad query from
        // parking a pooled connection.
        statement_timeout: 2000,
        application_name: 'med-router',
    });
    pool.on('error', err => {
        // An idle client threw. Don't crash the process, just log and let the
        // pool reconnect on the next acquire.
        logger.error({ err }, 'pg pool idle client error');
    });
    return pool;
}

export async function withClient<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await getPool().connect();
    try {
        return await fn(client);
    } finally {
        client.release();
    }
}

export async function closePool(): Promise<void> {
    if (pool) {
        await pool.end();
        pool = null;
    }
}
