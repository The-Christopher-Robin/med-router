import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { logger } from '../observability/logger.js';
import { incr } from '../observability/metrics.js';

export function registerErrorHandler(app: FastifyInstance): void {
    app.setErrorHandler((err, req, reply) => onError(err, req, reply));
}

function onError(err: unknown, req: FastifyRequest, reply: FastifyReply) {
    if (err instanceof ZodError) {
        incr('http.errors.validation');
        return reply.code(400).send({
            error: 'validation_failed',
            issues: err.issues.map(i => ({
                path: i.path.join('.'),
                message: i.message,
                code: i.code,
            })),
        });
    }

    const status = extractStatus(err);
    if (status >= 400 && status < 500) {
        incr('http.errors.4xx');
        return reply.code(status).send({ error: extractMessage(err) });
    }

    incr('http.errors.5xx');
    logger.error({ err, reqId: req.id, route: req.routeOptions?.url }, 'unhandled error');
    return reply.code(500).send({ error: 'internal_error', reqId: req.id });
}

function extractStatus(err: unknown): number {
    if (typeof err === 'object' && err !== null && 'statusCode' in err) {
        const v = (err as { statusCode?: unknown }).statusCode;
        if (typeof v === 'number') return v;
    }
    return 500;
}

function extractMessage(err: unknown): string {
    if (err instanceof Error) return err.message;
    return 'unknown_error';
}
