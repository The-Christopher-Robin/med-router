-- Initial schema for MedRouter.
-- Keeps tenant isolation at the row level; application layer enforces it on every read.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS tenants (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug         TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS specialists (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    npi          VARCHAR(10) NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    -- ICD-10 category prefixes this specialist covers (e.g. 'E11' for type-2 diabetes).
    icd10_prefixes TEXT[] NOT NULL DEFAULT '{}',
    cpt_codes    TEXT[] NOT NULL DEFAULT '{}',
    accepting_new_patients BOOLEAN NOT NULL DEFAULT true,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_specialists_icd10
    ON specialists USING GIN (icd10_prefixes);

CREATE TABLE IF NOT EXISTS encounters (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      UUID NOT NULL REFERENCES tenants(id),
    external_ref   TEXT,
    patient_hash   TEXT NOT NULL,       -- one-way hash, never raw PHI
    icd10_codes    TEXT[] NOT NULL,
    cpt_codes      TEXT[] NOT NULL DEFAULT '{}',
    ndc_codes      TEXT[] NOT NULL DEFAULT '{}',
    payload_enc    BYTEA NOT NULL,      -- envelope-encrypted full payload
    payload_iv     BYTEA NOT NULL,
    payload_tag    BYTEA NOT NULL,
    routed_to      UUID REFERENCES specialists(id),
    route_score    NUMERIC(5,4),
    status         TEXT NOT NULL DEFAULT 'received',
    received_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    routed_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_encounters_tenant_received
    ON encounters (tenant_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_encounters_status
    ON encounters (status)
    WHERE status <> 'routed';
