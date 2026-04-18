import { z } from 'zod';

// Loose but useful format validators. Real systems cross-check against a
// reference set (CMS NDC directory, CDC ICD-10-CM tables). Here we at least
// guarantee shape so downstream code can trust the fields.

// ICD-10-CM: one letter (A-T, V-Z), two digits, optional decimal + up to 4 more
// alphanumerics. Example: E11.9, S72.001A.
export const icd10 = z
    .string()
    .trim()
    .regex(/^[A-TV-Z][0-9][0-9A-Z](?:\.[0-9A-Z]{1,4})?$/, 'invalid ICD-10-CM code');

// CPT: 5 digits, optionally with a Cat-II "F" or Cat-III "T" suffix.
export const cpt = z
    .string()
    .trim()
    .regex(/^[0-9]{4}[0-9FT]$/, 'invalid CPT code');

// NDC: 10- or 11-digit in 4-4-2, 5-3-2, 5-4-1, or 5-4-2 format, with optional dashes.
export const ndc = z
    .string()
    .trim()
    .regex(
        /^(?:\d{4}-\d{4}-\d{2}|\d{5}-\d{3}-\d{2}|\d{5}-\d{4}-\d{1,2}|\d{10,11})$/,
        'invalid NDC code',
    );

export function normaliseNdc(raw: string): string {
    return raw.replace(/-/g, '');
}
