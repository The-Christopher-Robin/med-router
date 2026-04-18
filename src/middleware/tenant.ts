import type { FastifyRequest, FastifyReply } from 'fastify';

export interface TenantContext {
    id: string;
    slug: string;
}

declare module 'fastify' {
    interface FastifyRequest {
        tenant?: TenantContext;
    }
}

const TENANT_HEADER = 'x-tenant-id';
// Accept slug-style identifiers. In production an upstream API Gateway
// authoriser would resolve this to a verified tenant id; here we trust the
// header after shape checks, which is enough for a local/demo deployment.
const TENANT_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

export async function resolveTenant(
    req: FastifyRequest,
    reply: FastifyReply,
): Promise<void> {
    const raw = req.headers[TENANT_HEADER];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (!value || !TENANT_RE.test(value)) {
        await reply.code(401).send({ error: 'missing_or_invalid_tenant' });
        return;
    }
    req.tenant = { id: value, slug: value };
}
