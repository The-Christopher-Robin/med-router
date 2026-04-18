import type { EncounterInput } from '../schemas/clinical.js';
import { route, type RouteDecision } from '../services/router.js';

export type ToolName =
    | 'lookup_specialists'
    | 'score_match'
    | 'assess_urgency'
    | 'finalise_route';

export interface ToolCall {
    name: ToolName;
    args: Record<string, unknown>;
}

export interface ToolResult {
    name: ToolName;
    ok: boolean;
    data: unknown;
}

/**
 * The agent doesn't get to make clinical decisions on its own; it calls these
 * tools and the host service is what actually touches the database / writes
 * the routing decision. That's the gate that keeps a hallucinated answer from
 * ever hitting a real patient record.
 */
export async function runTool(
    call: ToolCall,
    ctx: { encounter: EncounterInput },
): Promise<ToolResult> {
    switch (call.name) {
        case 'lookup_specialists': {
            const decision = await route(ctx.encounter);
            return {
                name: 'lookup_specialists',
                ok: true,
                data: {
                    candidates: decision.specialist ? [decision.specialist] : [],
                    considered: decision.considered,
                },
            };
        }
        case 'score_match': {
            const decision = await route(ctx.encounter);
            return {
                name: 'score_match',
                ok: true,
                data: { score: decision.score, reason: decision.reason } satisfies Partial<RouteDecision>,
            };
        }
        case 'assess_urgency': {
            const hasEmergentCode = ctx.encounter.icd10.some(code =>
                EMERGENT_PREFIXES.some(p => code.startsWith(p)),
            );
            const level = hasEmergentCode ? 'emergent'
                : ctx.encounter.urgency === 'urgent' ? 'urgent'
                : 'routine';
            return {
                name: 'assess_urgency',
                ok: true,
                data: { level, reason: hasEmergentCode ? 'icd_emergent_prefix' : 'declared' },
            };
        }
        case 'finalise_route': {
            const decision = await route(ctx.encounter);
            return { name: 'finalise_route', ok: true, data: decision };
        }
        default: {
            return { name: call.name, ok: false, data: { error: 'unknown tool' } };
        }
    }
}

// Conservative list of ICD-10 chapter prefixes we auto-escalate. This is just
// a guard rail for the stub agent; in production this set lives in a
// tenant-configurable policy table.
const EMERGENT_PREFIXES = [
    'I21', // acute MI
    'I60', // subarachnoid hemorrhage
    'I61', // intracerebral hemorrhage
    'I63', // cerebral infarction
    'J96', // respiratory failure
    'R57', // shock
    'T78', // adverse effects / anaphylaxis
];
