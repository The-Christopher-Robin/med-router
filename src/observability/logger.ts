import pino from 'pino';
import { getEnv } from '../config/env.js';

const env = getEnv();

const transport = env.NODE_ENV === 'development'
    ? {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'SYS:standard' },
    }
    : undefined;

export const logger = pino({
    level: env.LOG_LEVEL,
    redact: {
        // Hard block on obvious PHI paths. Anything not listed here should never
        // reach a log call in the first place.
        paths: [
            'req.headers.authorization',
            'req.headers["x-api-key"]',
            'patient.*',
            'payload.patient',
            'payload.patient.*',
            'raw',
        ],
        remove: true,
    },
    ...(transport ? { transport } : {}),
});

export type Logger = typeof logger;
