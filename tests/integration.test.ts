import { describe, it, expect, beforeAll, afterAll, vi, beforeEach } from 'vitest';

// These must be set BEFORE any `src/` import runs, because modules like
// observability/logger.ts call getEnv() at load time and that result is cached.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'error';
process.env.RATE_LIMIT_MAX = '3';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

// In-memory state shared between the db and cache mocks, plus the seeded
// specialist the router should match on for ICD-10 I21/I10 payloads.

interface FakeRow { [key: string]: unknown; }

const tenants = new Map<string, string>(); // slug -> tenantId
const encounters: FakeRow[] = [];
const audit: FakeRow[] = [];
const specialists: FakeRow[] = [
    {
        id: 'spec-cardio-1',
        npi: '1000000001',
        display_name: 'Harborview Cardiology Clinic',
        icd10_prefixes: ['I10', 'I21', 'I25'],
        cpt_codes: ['93000', '99214'],
        accepting_new_patients: true,
    },
    {
        id: 'spec-endo-1',
        npi: '1000000002',
        display_name: 'Sound Endocrinology',
        icd10_prefixes: ['E11', 'E78'],
        cpt_codes: ['83036'],
        accepting_new_patients: true,
    },
];

function reset(): void {
    tenants.clear();
    encounters.length = 0;
    audit.length = 0;
}

// ------- Fake pg -------
const fakeClient = {
    async query(text: string, params: unknown[] = []) {
        const sql = text.trim();
        if (/^SELECT 1\b/i.test(sql)) return { rows: [{ '?column?': 1 }] };
        if (/FROM specialists/i.test(sql)) {
            return { rows: specialists.filter(s => s.accepting_new_patients) };
        }
        if (/^INSERT INTO tenants/i.test(sql)) {
            const slug = params[0] as string;
            let id = tenants.get(slug);
            if (!id) {
                id = `tenant-${tenants.size + 1}`;
                tenants.set(slug, id);
            }
            return { rows: [{ id }] };
        }
        if (/^INSERT INTO encounters/i.test(sql)) {
            const id = `enc-${encounters.length + 1}`;
            encounters.push({
                id,
                tenant_id: params[0],
                icd10_codes: params[3],
                cpt_codes: params[4],
                ndc_codes: params[5],
                routed_to: params[9],
                route_score: params[10],
                status: params[11],
            });
            return { rows: [{ id }] };
        }
        if (/^INSERT INTO audit_events/i.test(sql)) {
            audit.push({
                tenant_id: params[0],
                encounter_id: params[1],
                detail: params[2],
            });
            return { rows: [] };
        }
        return { rows: [] };
    },
    release() { /* no-op */ },
};

vi.mock('../src/services/db.js', () => {
    return {
        getPool: () => ({
            async query(text: string, params: unknown[] = []) {
                return fakeClient.query(text, params);
            },
            async connect() { return fakeClient; },
            async end() { /* no-op */ },
            on() { /* no-op */ },
        }),
        withClient: async <T,>(fn: (c: typeof fakeClient) => Promise<T>): Promise<T> => fn(fakeClient),
        closePool: async () => { /* no-op */ },
    };
});

// ------- Fake redis -------
const kv = new Map<string, string>();
const ttl = new Map<string, number>();

const fakeRedis = {
    async get(k: string) {
        const exp = ttl.get(k);
        if (exp && Date.now() > exp) {
            kv.delete(k);
            ttl.delete(k);
            return null;
        }
        return kv.get(k) ?? null;
    },
    async set(k: string, v: string, _mode?: string, seconds?: number) {
        kv.set(k, v);
        if (seconds) ttl.set(k, Date.now() + seconds * 1000);
        return 'OK';
    },
    async incr(k: string) {
        const n = Number(kv.get(k) ?? '0') + 1;
        kv.set(k, String(n));
        return n;
    },
    async expire(k: string, seconds: number) {
        ttl.set(k, Date.now() + seconds * 1000);
        return 1;
    },
    async ping() { return 'PONG'; },
    async quit() { return 'OK'; },
    multi() {
        const ops: (() => Promise<unknown>)[] = [];
        const chain = {
            incr: (k: string) => { ops.push(() => fakeRedis.incr(k)); return chain; },
            expire: (k: string, s: number) => { ops.push(() => fakeRedis.expire(k, s)); return chain; },
            async exec() {
                const out: [Error | null, unknown][] = [];
                for (const op of ops) out.push([null, await op()]);
                return out;
            },
        };
        return chain;
    },
    on() { /* no-op */ },
};

vi.mock('../src/services/cache.js', async () => {
    return {
        getRedis: () => fakeRedis,
        cached: async <T,>(_key: string, _ttlSec: number, loader: () => Promise<T>) => {
            const value = await loader();
            return { value, hit: false };
        },
        closeRedis: async () => { /* no-op */ },
    };
});

// Now that mocks are registered, import the server builder.
const { buildServer } = await import('../src/server.js');
import type { FastifyInstance } from 'fastify';

let app: FastifyInstance;

beforeAll(async () => {
    app = await buildServer();
});

afterAll(async () => {
    await app.close();
});

beforeEach(() => {
    reset();
    kv.clear();
    ttl.clear();
});

function payload(overrides: Partial<{ icd10: string[]; cpt: string[]; ndc: string[] }> = {}) {
    return {
        encounter: {
            patient: { pseudonym: 'pseudo-abcd1234', yearOfBirth: 1974, sexAtBirth: 'F' },
            reportedAt: '2026-04-17T12:00:00-07:00',
            chiefComplaint: 'chest discomfort after exertion',
            icd10: overrides.icd10 ?? ['I21.3', 'I10'],
            cpt:   overrides.cpt   ?? ['99214'],
            ndc:   overrides.ndc   ?? [],
            urgency: 'routine',
        },
    };
}

describe('POST /v1/encounters (integration)', () => {
    it('rejects a request with no tenant header', async () => {
        const res = await app.inject({
            method: 'POST',
            url: '/v1/encounters',
            payload: payload(),
        });
        expect(res.statusCode).toBe(401);
    });

    it('routes an I21 encounter to the cardiology specialist with a sensible score', async () => {
        const res = await app.inject({
            method: 'POST',
            url: '/v1/encounters',
            headers: { 'content-type': 'application/json', 'x-tenant-id': 'demo-clinic' },
            payload: payload(),
        });
        expect(res.statusCode).toBe(202);
        const body = res.json() as {
            encounterId: string;
            routing: { specialistId: string | null; specialistName: string | null; score: number };
            stateTrace: Array<{ state: string }>;
            latencyMs: number;
        };
        expect(body.routing.specialistId).toBe('spec-cardio-1');
        expect(body.routing.specialistName).toBe('Harborview Cardiology Clinic');
        expect(body.routing.score).toBeGreaterThan(0);
        expect(body.routing.score).toBeLessThanOrEqual(1);
        expect(body.stateTrace.at(-1)?.state).toBe('routed');
        expect(encounters).toHaveLength(1);
        expect(audit).toHaveLength(1);
    });

    it('routes an E11 encounter to the endocrinology specialist instead', async () => {
        const res = await app.inject({
            method: 'POST',
            url: '/v1/encounters',
            headers: { 'content-type': 'application/json', 'x-tenant-id': 'demo-clinic' },
            payload: payload({ icd10: ['E11.9'], cpt: [] }),
        });
        expect(res.statusCode).toBe(202);
        const body = res.json() as { routing: { specialistId: string } };
        expect(body.routing.specialistId).toBe('spec-endo-1');
    });

    it('validates payloads and returns 400 on malformed ICD codes', async () => {
        const res = await app.inject({
            method: 'POST',
            url: '/v1/encounters',
            headers: { 'content-type': 'application/json', 'x-tenant-id': 'demo-clinic' },
            payload: { encounter: { ...payload().encounter, icd10: ['not-a-code'] } },
        });
        expect(res.statusCode).toBe(400);
        const body = res.json() as { error: string; issues: Array<{ path: string }> };
        expect(body.error).toBe('validation_failed');
        expect(body.issues.length).toBeGreaterThan(0);
    });

    it('enforces per-tenant rate limits', async () => {
        // RATE_LIMIT_MAX=3 in beforeAll. Fourth request in the window should 429.
        const hits = [];
        for (let i = 0; i < 4; i++) {
            const res = await app.inject({
                method: 'POST',
                url: '/v1/encounters',
                headers: { 'content-type': 'application/json', 'x-tenant-id': 'noisy-tenant' },
                payload: payload(),
            });
            hits.push(res.statusCode);
        }
        expect(hits.slice(0, 3).every(c => c === 202)).toBe(true);
        expect(hits[3]).toBe(429);
    });

    it('does not leak across tenants (rate limit bucket is per tenant)', async () => {
        for (let i = 0; i < 3; i++) {
            await app.inject({
                method: 'POST',
                url: '/v1/encounters',
                headers: { 'content-type': 'application/json', 'x-tenant-id': 'noisy-tenant' },
                payload: payload(),
            });
        }
        const res = await app.inject({
            method: 'POST',
            url: '/v1/encounters',
            headers: { 'content-type': 'application/json', 'x-tenant-id': 'quiet-tenant' },
            payload: payload(),
        });
        expect(res.statusCode).toBe(202);
    });
});

describe('GET /healthz and /readyz', () => {
    it('healthz returns ok without touching dependencies', async () => {
        const res = await app.inject({ method: 'GET', url: '/healthz' });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ status: 'ok' });
    });

    it('readyz probes postgres and redis and returns their status', async () => {
        const res = await app.inject({ method: 'GET', url: '/readyz' });
        expect(res.statusCode).toBe(200);
        const body = res.json() as { status: string; checks: { postgres: string; redis: string } };
        expect(body.status).toBe('ready');
        expect(body.checks.postgres).toBe('ok');
        expect(body.checks.redis).toBe('ok');
    });
});
