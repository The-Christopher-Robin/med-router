# med-router

Real-time clinical data ingestion service. Accepts encounter payloads with
ICD-10, CPT, and NDC codes, scores them against a specialist directory,
and streams the routing decision back over WebSockets. Comes with an LLM
triage agent driven by a small state machine and a tool-calling loop, plus
Terraform for ECS Fargate + RDS + VPC.

## Stack

- **Runtime**: Node.js 20 + TypeScript, Fastify
- **Data**: PostgreSQL (RDS in prod), Redis (cache + per-tenant rate limit)
- **Agent**: OpenAI-compatible API with a local stub fallback; prompt-cache
  keyed by hash of `(model, messages)` to drop TTFT on repeat traffic
- **Infra**: AWS ECS Fargate behind API Gateway, VPC with private subnets,
  KMS-encrypted RDS, CloudWatch logs + alarms
- **Validation**: Zod schemas for payloads and ICD/CPT/NDC code shapes
- **Tests**: Vitest

## Running locally

```bash
cp .env.example .env
docker compose up -d postgres redis
npm install
npm run migrate
npm run seed
npm run dev
```

Hit it:

```bash
curl -s http://localhost:8080/v1/encounters \
  -H 'content-type: application/json' \
  -H 'x-tenant-id: demo-clinic' \
  -d '{
    "encounter": {
      "patient": { "pseudonym": "pseudo-abcd1234", "yearOfBirth": 1974 },
      "reportedAt": "2026-04-17T12:00:00-07:00",
      "chiefComplaint": "chest discomfort after exertion",
      "icd10": ["I21.3", "I10"],
      "cpt":  ["99214"],
      "ndc":  []
    }
  }' | jq
```

Subscribe to real-time decisions for a tenant:

```bash
wscat -c ws://localhost:8080/v1/stream -H 'x-tenant-id: demo-clinic'
```

## Endpoints

- `POST /v1/encounters` — ingest + route. Returns the routing decision, the
  state-machine trace, and an `encounterId` persisted in PostgreSQL.
- `GET  /v1/stream` — WebSocket. Fans out routing decisions for the caller's
  tenant as they happen.
- `GET  /healthz` — liveness
- `GET  /readyz` — readiness (Postgres + Redis pings)
- `GET  /metrics` — counters + latency histograms + prompt-cache size

## Architecture (one paragraph)

A request lands on Fastify, goes through tenant resolution and a Redis-backed
fixed-window rate limiter, is validated by Zod, and is then handed to the
triage module. Triage drives a small state machine. When no LLM key is
configured the machine short-circuits to a deterministic scorer against the
specialist directory. When a key is present it runs a tool-calling loop with
a capped step budget, where the only tools available are ones that read or
score against PostgreSQL. Either way the host code is what actually writes
the routing decision — the agent never gets direct DB write access. Every
encounter payload is envelope-encrypted before it lands in `encounters`, and
every ingest + routing decision is mirrored into an append-only `audit_events`
table. Routing results are broadcast to any WebSocket subscribers for that
tenant.

## Layout

```
src/
  index.ts           # entrypoint + signal handling
  server.ts          # Fastify assembly
  config/env.ts      # typed env schema
  middleware/        # tenant, rate limit, error handler
  schemas/           # Zod payload + ICD/CPT/NDC validators
  routes/            # ingest, stream (WebSocket), health
  services/          # pg pool, redis, kms envelope, specialist router
  agent/             # state machine, tools, triage orchestrator, llm client, prompt cache
  observability/     # pino logger, in-proc metrics
db/migrations/       # SQL applied in order by scripts/migrate.ts
terraform/           # VPC, RDS, IAM, ECS Fargate, CloudWatch alarms
scripts/             # migrate, seed, load-test
tests/               # vitest
```

## Tests

```bash
npm test
```

## Deploy notes

`terraform/` is production-shaped but intentionally stops short of wiring
API Gateway + VPC link, since that's usually the piece that differs most
between environments. The ECS service, RDS instance, IAM roles, KMS key,
CloudWatch log group, and alarms are all there. Fill in a `terraform.tfvars`
with `aws_region`, `env`, and `service_image`, then `terraform init` +
`terraform plan`.

## License

MIT.
