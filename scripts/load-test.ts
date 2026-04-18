// Minimal load driver. Fires N concurrent ingests at a running server and
// reports p50/p95/p99/max latency plus success rate. Not a replacement for a
// real k6/Vegeta run, but enough to sanity-check changes locally.

interface Sample { ms: number; status: number; }

const TARGET = process.env.TARGET ?? 'http://localhost:8080';
const TENANTS = (process.env.TENANTS ?? 'demo-clinic,acme-health').split(',');
const TOTAL = Number(process.env.TOTAL ?? 200);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 20);

const icdPool = [
    ['E11.9'],
    ['I10'],
    ['J45.909'],
    ['M54.5'],
    ['I21.3'],
    ['G40.909'],
    ['K21.9', 'J45.909'],
    ['E11.65', 'I10'],
];

function pick<T>(arr: T[]): T {
    const idx = Math.floor(Math.random() * arr.length);
    return arr[idx]!;
}

function buildPayload() {
    return {
        encounter: {
            externalRef: `lt-${Math.random().toString(36).slice(2, 10)}`,
            patient: {
                pseudonym: `pseudo-${Math.random().toString(36).slice(2, 14)}`,
                yearOfBirth: 1960 + Math.floor(Math.random() * 50),
                sexAtBirth: pick(['F', 'M'] as const),
            },
            reportedAt: new Date().toISOString(),
            chiefComplaint: 'chest discomfort after exertion',
            icd10: pick(icdPool),
            cpt: Math.random() < 0.4 ? ['99214'] : [],
            ndc: [],
            urgency: Math.random() < 0.1 ? 'urgent' : 'routine',
        },
    };
}

async function oneRequest(): Promise<Sample> {
    const tenant = pick(TENANTS);
    const body = JSON.stringify(buildPayload());
    const started = performance.now();
    const res = await fetch(`${TARGET}/v1/encounters`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'x-tenant-id': tenant,
        },
        body,
    });
    await res.text();
    return { ms: performance.now() - started, status: res.status };
}

function pct(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
    return sorted[idx]!;
}

async function worker(remaining: { n: number }, samples: Sample[]): Promise<void> {
    while (remaining.n > 0) {
        remaining.n -= 1;
        try {
            const s = await oneRequest();
            samples.push(s);
        } catch (err) {
            samples.push({ ms: -1, status: 0 });
        }
    }
}

async function main() {
    console.log(`load-test: ${TOTAL} requests at ${CONCURRENCY} concurrency -> ${TARGET}`);
    const remaining = { n: TOTAL };
    const samples: Sample[] = [];
    const workers = Array.from({ length: CONCURRENCY }, () => worker(remaining, samples));
    const overallStart = performance.now();
    await Promise.all(workers);
    const wall = performance.now() - overallStart;

    const ok = samples.filter(s => s.status >= 200 && s.status < 300);
    const latencies = ok.map(s => s.ms).sort((a, b) => a - b);
    console.log(JSON.stringify({
        total: samples.length,
        ok: ok.length,
        error_rate: +(1 - ok.length / samples.length).toFixed(4),
        rps: +((samples.length / wall) * 1000).toFixed(1),
        p50_ms: +pct(latencies, 50).toFixed(1),
        p95_ms: +pct(latencies, 95).toFixed(1),
        p99_ms: +pct(latencies, 99).toFixed(1),
        max_ms: +(latencies.at(-1) ?? 0).toFixed(1),
        wall_ms: +wall.toFixed(0),
    }, null, 2));
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
