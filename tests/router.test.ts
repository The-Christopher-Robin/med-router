import { describe, it, expect } from 'vitest';
import { scoreSpecialist, type SpecialistRow } from '../src/services/router.js';
import type { EncounterInput } from '../src/schemas/clinical.js';

const cardio: SpecialistRow = {
    id: '11111111-1111-1111-1111-111111111111',
    npi: '1000000001',
    display_name: 'Harborview Cardiology Clinic',
    icd10_prefixes: ['I10', 'I21', 'I25'],
    cpt_codes: ['93000', '99214'],
    accepting_new_patients: true,
};

const endo: SpecialistRow = {
    id: '22222222-2222-2222-2222-222222222222',
    npi: '1000000002',
    display_name: 'Sound Endocrinology',
    icd10_prefixes: ['E11', 'E78'],
    cpt_codes: ['83036'],
    accepting_new_patients: true,
};

const closed: SpecialistRow = {
    id: '33333333-3333-3333-3333-333333333333',
    npi: '1000000003',
    display_name: 'Closed Clinic',
    icd10_prefixes: ['I10', 'E11'],
    cpt_codes: [],
    accepting_new_patients: false,
};

function enc(overrides: Partial<EncounterInput>): EncounterInput {
    return {
        patient: { pseudonym: 'pseudo-abcdef12', yearOfBirth: 1970 },
        reportedAt: '2026-04-17T12:00:00-07:00',
        chiefComplaint: 'x',
        icd10: ['I10'],
        cpt: [],
        ndc: [],
        urgency: 'routine',
        ...overrides,
    };
}

describe('specialist scoring', () => {
    it('gives a nonzero score when ICD-10 category prefix matches', () => {
        const s = scoreSpecialist(enc({ icd10: ['I21.3'] }), cardio);
        expect(s).toBeGreaterThan(0);
    });

    it('returns zero when no prefix or CPT overlaps', () => {
        expect(scoreSpecialist(enc({ icd10: ['J45.909'] }), endo)).toBe(0);
    });

    it('never routes to a specialist not accepting new patients', () => {
        expect(scoreSpecialist(enc({ icd10: ['I10'] }), closed)).toBe(0);
    });

    it('emergent urgency boosts the score but stays within [0,1]', () => {
        const routine = scoreSpecialist(enc({ icd10: ['I21.3'], urgency: 'routine' }), cardio);
        const emergent = scoreSpecialist(enc({ icd10: ['I21.3'], urgency: 'emergent' }), cardio);
        expect(emergent).toBeGreaterThan(routine);
        expect(emergent).toBeLessThanOrEqual(1);
    });

    it('picks the stronger overlap between two candidates', () => {
        const e = enc({ icd10: ['E11.9', 'E78.5'] });
        expect(scoreSpecialist(e, endo)).toBeGreaterThan(scoreSpecialist(e, cardio));
    });
});
