import type { EncounterInput } from '../schemas/clinical.js';
import { LLMClient, type ChatMessage } from './llmClient.js';
import { runTool, type ToolCall } from './tools.js';
import { StateMachine } from './stateMachine.js';
import { route, type RouteDecision } from '../services/router.js';
import { logger } from '../observability/logger.js';

const SYSTEM_PROMPT = `You are a clinical triage assistant. Return a JSON object with
two keys: "tools" (an array of tool calls to run next) and "done" (boolean).
Allowed tool names: lookup_specialists, score_match, assess_urgency,
finalise_route. When done is true, include "summary" with a one-sentence
plain-English justification for the routing decision. Never fabricate NPIs
or clinician names; the host service fills those in from the database.`;

export interface TriageOutcome {
    decision: RouteDecision;
    summary: string;
    trace: ReadonlyArray<unknown>;
    toolCount: number;
}

export async function triage(encounter: EncounterInput): Promise<TriageOutcome> {
    const llm = new LLMClient();
    const sm = new StateMachine();
    sm.send({ type: 'start' });

    let toolCount = 0;
    const maxSteps = 4;

    // For the stub model we short-circuit to the deterministic router. Real
    // API path runs the tool-calling loop below.
    if (!llm.useRealApi) {
        const decision = await route(encounter);
        sm.send({ type: 'score_ready' });
        sm.send({ type: 'finalise' });
        return {
            decision,
            summary: buildFallbackSummary(encounter, decision),
            trace: sm.trace,
            toolCount: 0,
        };
    }

    const messages: ChatMessage[] = [
        { role: 'system', content: SYSTEM_PROMPT },
        {
            role: 'user',
            content: `Encounter: ${JSON.stringify({
                icd10: encounter.icd10,
                cpt: encounter.cpt,
                ndc: encounter.ndc,
                urgency: encounter.urgency,
                chiefComplaint: encounter.chiefComplaint,
            })}`,
        },
    ];

    for (let step = 0; step < maxSteps; step++) {
        const reply = await llm.complete({ messages });
        messages.push({ role: 'assistant', content: reply });

        let parsed: { tools?: ToolCall[]; done?: boolean; summary?: string } = {};
        try {
            parsed = JSON.parse(extractJson(reply));
        } catch (err) {
            logger.warn({ err, reply }, 'triage: reply was not valid JSON, falling back');
            const decision = await route(encounter);
            sm.send({ type: 'error' });
            return {
                decision,
                summary: buildFallbackSummary(encounter, decision),
                trace: sm.trace,
                toolCount,
            };
        }

        if (parsed.tools && parsed.tools.length > 0) {
            sm.send({ type: 'tool_requested' });
            for (const call of parsed.tools) {
                const result = await runTool(call, { encounter });
                toolCount += 1;
                messages.push({
                    role: 'tool',
                    content: JSON.stringify(result.data),
                });
            }
            sm.send({ type: 'tool_resolved' });
        }

        if (parsed.done) {
            sm.send({ type: 'score_ready' });
            const decision = await route(encounter);
            sm.send({ type: 'finalise' });
            return {
                decision,
                summary: parsed.summary ?? buildFallbackSummary(encounter, decision),
                trace: sm.trace,
                toolCount,
            };
        }
    }

    // Hit step limit. Prefer the deterministic router over an inconclusive LLM.
    const decision = await route(encounter);
    sm.send({ type: 'score_ready' });
    sm.send({ type: 'finalise' });
    return {
        decision,
        summary: buildFallbackSummary(encounter, decision),
        trace: sm.trace,
        toolCount,
    };
}

function buildFallbackSummary(encounter: EncounterInput, decision: RouteDecision): string {
    if (!decision.specialist) {
        return `No accepting specialist matched ICD codes ${encounter.icd10.join(', ')}.`;
    }
    return `Routed to ${decision.specialist.display_name} (score ${decision.score}) based on ${decision.reason}.`;
}

function extractJson(raw: string): string {
    // Models sometimes wrap JSON in markdown fences. Peel those off before parse.
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenced?.[1]) return fenced[1].trim();
    return raw.trim();
}
