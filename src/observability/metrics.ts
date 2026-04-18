// Tiny counter/timer registry. Not Prometheus, not OpenTelemetry. Enough to
// drive the CloudWatch EMF-style structured logs and the /metrics endpoint
// without adding a full stack for a one-service demo.

type Buckets = number[];

interface Histogram {
    count: number;
    sum: number;
    buckets: Buckets;
    bucketCounts: number[];
}

const counters = new Map<string, number>();
const histograms = new Map<string, Histogram>();

const defaultBuckets: Buckets = [5, 10, 25, 50, 100, 180, 300, 500, 1000, 2500];

export function incr(name: string, by = 1): void {
    counters.set(name, (counters.get(name) ?? 0) + by);
}

export function observe(name: string, valueMs: number): void {
    let h = histograms.get(name);
    if (!h) {
        h = {
            count: 0,
            sum: 0,
            buckets: defaultBuckets,
            bucketCounts: new Array(defaultBuckets.length + 1).fill(0),
        };
        histograms.set(name, h);
    }
    h.count += 1;
    h.sum += valueMs;
    let placed = false;
    for (let i = 0; i < h.buckets.length; i++) {
        if (valueMs <= h.buckets[i]!) {
            h.bucketCounts[i] = (h.bucketCounts[i] ?? 0) + 1;
            placed = true;
            break;
        }
    }
    if (!placed) {
        const last = h.bucketCounts.length - 1;
        h.bucketCounts[last] = (h.bucketCounts[last] ?? 0) + 1;
    }
}

export function snapshot() {
    const out: Record<string, unknown> = {
        counters: Object.fromEntries(counters),
        histograms: {} as Record<string, unknown>,
    };
    for (const [name, h] of histograms) {
        (out.histograms as Record<string, unknown>)[name] = {
            count: h.count,
            sum_ms: h.sum,
            avg_ms: h.count === 0 ? 0 : +(h.sum / h.count).toFixed(2),
            buckets: h.buckets,
            bucket_counts: h.bucketCounts,
        };
    }
    return out;
}

export function reset(): void {
    counters.clear();
    histograms.clear();
}
