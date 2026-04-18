import type { FastifyInstance } from 'fastify';
import { IngestRequest, type EncounterInput } from '../schemas/clinical.js';
import { resolveTenant } from '../middleware/tenant.js';
import { perTenantRateLimit } from '../middleware/rateLimit.js';
import { withClient } from '../services/db.js';
import { seal } from '../services/kms.js';
import { triage } from '../agent/triage.js';
import { broadcastRouting } from './stream.js';
import { incr, observe } from '../observability/metrics.js';
import { logger } from '../observability/logger.js';

export async function registerIngestRoutes(app: FastifyInstance): Promise<void> {
    app.addHook('preHandler', async (req, reply) => {
        if (!req.url.startsWith('/v1/')) return;
        await resolveTenant(req, reply);
        if (reply.sent) return;
        await perTenantRateLimit(req, reply);
    });

    app.post('/v1/encounters', async (req, reply) => {
        const started = performance.now();
        const parsed = IngestRequest.parse(req.body);
        const encounter = parsed.encounter;
        const tenant = req.tenant!;

        const sealed = seal(JSON.stringify(encounter));
        const outcome = await triage(encounter);

        const encounterId = await persistEncounter({
            tenantSlug: tenant.slug,
            encounter,
            sealed,
            routedTo: outcome.decision.specialist?.id ?? null,
            score: outcome.decision.score,
        });

        incr('ingest.encounters');
        if (outcome.decision.specialist) incr('ingest.routed');
        else incr('ingest.unrouted');

        const elapsed = performance.now() - started;
        observe('ingest.latency_ms', elapsed);

        // Fan out to any WebSocket clients listening for this tenant. If nobody
        // is subscribed this is effectively free.
        broadcastRouting(tenant.slug, {
            type: 'routing_decision',
            encounterId,
            specialistId: outcome.decision.specialist?.id ?? null,
            specialistName: outcome.decision.specialist?.display_name ?? null,
            score: outcome.decision.score,
            summary: outcome.summary,
            reason: outcome.decision.reason,
            latencyMs: +elapsed.toFixed(1),
            at: new Date().toISOString(),
        });

        logger.info(
            {
                tenant: tenant.slug,
                encounterId,
                codes: encounter.icd10.length,
                routed: Boolean(outcome.decision.specialist),
                score: outcome.decision.score,
                latencyMs: +elapsed.toFixed(1),
                toolCalls: outcome.toolCount,
            },
            'encounter ingested',
        );

        return reply.code(202).send({
            encounterId,
            routing: {
                specialistId: outcome.decision.specialist?.id ?? null,
                specialistName: outcome.decision.specialist?.display_name ?? null,
                score: outcome.decision.score,
                reason: outcome.decision.reason,
                summary: outcome.summary,
                considered: outcome.decision.considered,
            },
            stateTrace: outcome.trace,
            latencyMs: +elapsed.toFixed(1),
        });
    });
}

interface PersistArgs {
    tenantSlug: string;
    encounter: EncounterInput;
    sealed: ReturnType<typeof seal>;
    routedTo: string | null;
    score: number;
}

async function persistEncounter(args: PersistArgs): Promise<string> {
    return withClient(async client => {
        const t = await client.query<{ id: string }>(
            `INSERT INTO tenants (slug, display_name)
             VALUES ($1, $1)
             ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug
             RETURNING id`,
            [args.tenantSlug],
        );
        const tenantId = t.rows[0]!.id;

        const { rows } = await client.query<{ id: string }>(
            `INSERT INTO encounters (
                tenant_id, external_ref, patient_hash,
                icd10_codes, cpt_codes, ndc_codes,
                payload_enc, payload_iv, payload_tag,
                routed_to, route_score, status, routed_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
             )
             RETURNING id`,
            [
                tenantId,
                args.encounter.externalRef ?? null,
                args.encounter.patient.pseudonym,
                args.encounter.icd10,
                args.encounter.cpt,
                args.encounter.ndc,
                args.sealed.ciphertext,
                args.sealed.iv,
                args.sealed.tag,
                args.routedTo,
                args.score,
                args.routedTo ? 'routed' : 'received',
                args.routedTo ? new Date() : null,
            ],
        );
        const encounterId = rows[0]!.id;

        await client.query(
            `INSERT INTO audit_events (tenant_id, encounter_id, event_type, actor, detail)
             VALUES ($1, $2, 'ingest', 'api', $3)`,
            [
                tenantId,
                encounterId,
                JSON.stringify({
                    icd10Count: args.encounter.icd10.length,
                    cptCount: args.encounter.cpt.length,
                    ndcCount: args.encounter.ndc.length,
                    urgency: args.encounter.urgency,
                }),
            ],
        );

        return encounterId;
    });
}
