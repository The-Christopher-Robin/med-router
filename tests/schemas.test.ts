import { describe, it, expect } from 'vitest';
import { Encounter } from '../src/schemas/clinical.js';
import { icd10, cpt, ndc, normaliseNdc } from '../src/schemas/codes.js';

describe('code validators', () => {
    it('accepts common ICD-10-CM codes', () => {
        for (const c of ['E11.9', 'I10', 'J45.909', 'S72.001A', 'M54.5']) {
            expect(() => icd10.parse(c)).not.toThrow();
        }
    });

    it('rejects obviously wrong ICD-10 shapes', () => {
        for (const c of ['11.9', 'E1', 'e11.9', 'XX.99', '', 'E11.']) {
            expect(() => icd10.parse(c)).toThrow();
        }
    });

    it('accepts five-digit CPT and Cat II/III variants', () => {
        for (const c of ['99214', '99213', '0074T', '1036F']) {
            expect(() => cpt.parse(c)).not.toThrow();
        }
    });

    it('rejects bad CPT shapes', () => {
        for (const c of ['9921', '999999', 'ABCDE', '99214X']) {
            expect(() => cpt.parse(c)).toThrow();
        }
    });

    it('accepts 10- and 11-digit NDCs in the common segmentations', () => {
        for (const c of ['0002-3228-30', '00002322830', '0002-1407-17', '00409-7984-02']) {
            expect(() => ndc.parse(c)).not.toThrow();
        }
    });

    it('normalises dashed NDCs to digit-only form', () => {
        expect(normaliseNdc('0002-3228-30')).toBe('0002322830');
        expect(normaliseNdc('00002-3228-30')).toBe('00002322830');
    });
});

describe('encounter schema', () => {
    const base = {
        patient: { pseudonym: 'pseudo-abcdef12', yearOfBirth: 1974, sexAtBirth: 'F' as const },
        reportedAt: '2026-04-17T12:00:00-07:00',
        chiefComplaint: 'chest discomfort after exertion',
        icd10: ['I10', 'E11.9'],
        cpt: ['99214'],
        ndc: ['0002-3228-30'],
        urgency: 'routine' as const,
    };

    it('parses a valid payload', () => {
        expect(() => Encounter.parse(base)).not.toThrow();
    });

    it('defaults cpt/ndc to empty arrays when omitted', () => {
        const { cpt: _c, ndc: _n, ...rest } = base;
        const parsed = Encounter.parse(rest);
        expect(parsed.cpt).toEqual([]);
        expect(parsed.ndc).toEqual([]);
    });

    it('rejects payloads with zero ICD codes', () => {
        expect(() => Encounter.parse({ ...base, icd10: [] })).toThrow();
    });

    it('rejects future-year yearOfBirth', () => {
        expect(() => Encounter.parse({
            ...base,
            patient: { ...base.patient, yearOfBirth: 3000 },
        })).toThrow();
    });
});
