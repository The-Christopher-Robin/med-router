import type pg from 'pg';
import { withClient } from './db.js';
import { cached } from './cache.js';
import type { EncounterInput } from '../schemas/clinical.js';

export interface SpecialistRow {
    id: string;
    npi: string;
    display_name: string;
    icd10_prefixes: string[];
    cpt_codes: string[];
    accepting_new_patients: boolean;
}

export interface RouteDecision {
    specialist: SpecialistRow | null;
    score: number;
    reason: string;
    considered: number;
}

const SPECIALIST_CACHE_KEY = 'specialists:accepting:v1';
const SPECIALIST_CACHE_TTL = 30; // seconds. Warm enough to hide RDS latency,
                                  // cold enough that on-call toggles show up fast.

async function loadSpecialists(client: pg.PoolClient): Promise<SpecialistRow[]> {
    const { rows } = await client.query<SpecialistRow>(
        `SELECT id, npi, display_name, icd10_prefixes, cpt_codes, accepting_new_patients
         FROM specialists
         WHERE accepting_new_patients = true`,
    );
    return rows;
}

export async function getCandidateSpecialists(): Promise<SpecialistRow[]> {
    const { value } = await cached<SpecialistRow[]>(
        SPECIALIST_CACHE_KEY,
        SPECIALIST_CACHE_TTL,
        () => withClient(loadSpecialists),
    );
    return value;
}

/**
 * Deterministic score for (encounter, specialist). The agent can override this
 * but the router exists so we always have a fallback even if the LLM is down.
 *
 * Scoring:
 *   +1.0 for each ICD-10 code whose 3-letter category is in the specialist's
 *        covered prefixes.
 *   +0.4 for each CPT code the specialist lists.
 *   +0.25 urgency boost when encounter is marked emergent.
 * Score is normalised to [0, 1] by dividing by the number of ICD codes in
 * the encounter + 1 so long code lists don't trivially beat focused ones.
 */
export function scoreSpecialist(
    encounter: EncounterInput,
    s: SpecialistRow,
): number {
    if (!s.accepting_new_patients) return 0;
    let raw = 0;
    const prefixSet = new Set(s.icd10_prefixes.map(p => p.toUpperCase()));
    for (const code of encounter.icd10) {
        const prefix = code.slice(0, 3).toUpperCase();
        if (prefixSet.has(prefix)) raw += 1.0;
    }
    const cptSet = new Set(s.cpt_codes);
    for (const code of encounter.cpt) {
        if (cptSet.has(code)) raw += 0.4;
    }
    if (encounter.urgency === 'emergent') raw += 0.25;
    const denom = encounter.icd10.length + 1;
    return Math.min(1, raw / denom);
}

export async function route(encounter: EncounterInput): Promise<RouteDecision> {
    const candidates = await getCandidateSpecialists();
    let best: SpecialistRow | null = null;
    let bestScore = 0;
    for (const c of candidates) {
        const s = scoreSpecialist(encounter, c);
        if (s > bestScore) {
            bestScore = s;
            best = c;
        }
    }
    if (!best || bestScore === 0) {
        return {
            specialist: null,
            score: 0,
            reason: 'no_match',
            considered: candidates.length,
        };
    }
    return {
        specialist: best,
        score: +bestScore.toFixed(4),
        reason: encounter.urgency === 'emergent' ? 'icd_match_emergent' : 'icd_match',
        considered: candidates.length,
    };
}
