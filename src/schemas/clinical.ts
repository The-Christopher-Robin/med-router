import { z } from 'zod';
import { icd10, cpt, ndc } from './codes.js';

export const PatientRef = z.object({
    // PHI must never be logged raw. We keep a stable pseudonym the client
    // supplies (e.g. a per-tenant HMAC) and a year-of-birth for rough cohorting.
    pseudonym: z.string().min(8).max(128),
    yearOfBirth: z.number().int().gte(1900).lte(new Date().getFullYear()),
    sexAtBirth: z.enum(['F', 'M', 'I', 'U']).optional(),
    zip3: z.string().regex(/^\d{3}$/, 'zip3 must be three digits').optional(),
});

export const Encounter = z.object({
    externalRef: z.string().min(1).max(64).optional(),
    patient: PatientRef,
    reportedAt: z.string().datetime({ offset: true }),
    chiefComplaint: z.string().min(2).max(500),
    icd10: z.array(icd10).min(1).max(20),
    cpt: z.array(cpt).max(20).default([]),
    ndc: z.array(ndc).max(20).default([]),
    urgency: z.enum(['routine', 'urgent', 'emergent']).default('routine'),
    notes: z.string().max(4000).optional(),
});

export type EncounterInput = z.infer<typeof Encounter>;

export const IngestRequest = z.object({
    encounter: Encounter,
});

export type IngestRequestType = z.infer<typeof IngestRequest>;
