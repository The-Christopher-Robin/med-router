-- Audit trail for every ingest + routing decision.
-- Keep this append-only so we can replay a day if the router ever behaves oddly.

CREATE TABLE IF NOT EXISTS audit_events (
    id          BIGSERIAL PRIMARY KEY,
    tenant_id   UUID NOT NULL,
    encounter_id UUID,
    event_type  TEXT NOT NULL,
    actor       TEXT NOT NULL,
    detail      JSONB NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_tenant_time
    ON audit_events (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_encounter
    ON audit_events (encounter_id)
    WHERE encounter_id IS NOT NULL;

-- Materialised-ish view used by the health check. Cheap enough to query live for now.
CREATE OR REPLACE VIEW recent_ingest_stats AS
SELECT tenant_id,
       COUNT(*)                                   AS total,
       COUNT(*) FILTER (WHERE status = 'routed')  AS routed,
       COUNT(*) FILTER (WHERE status = 'failed')  AS failed,
       MAX(received_at)                           AS last_seen
FROM encounters
WHERE received_at > now() - INTERVAL '15 minutes'
GROUP BY tenant_id;
