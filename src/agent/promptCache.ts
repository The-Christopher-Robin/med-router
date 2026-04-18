import crypto from 'node:crypto';
import { getEnv } from '../config/env.js';

// Small LRU keyed by (model, messages-hash). Speeds up the common case where
// the same encounter shape is replayed (load tests, retries, idempotent
// re-ingest). On a warm cache we skip the network round-trip entirely so TTFT
// collapses to "however fast the first token streams out of local memory".

interface Entry {
    value: string;
    at: number;
}

const map = new Map<string, Entry>();
let cap = 0;

function initIfNeeded() {
    if (cap === 0) cap = getEnv().PROMPT_CACHE_SIZE;
}

export function makeKey(model: string, messages: unknown): string {
    const h = crypto.createHash('sha256');
    h.update(model);
    h.update('\x00');
    h.update(JSON.stringify(messages));
    return h.digest('hex');
}

export function get(key: string): string | null {
    initIfNeeded();
    const hit = map.get(key);
    if (!hit) return null;
    // Touch for LRU ordering.
    map.delete(key);
    map.set(key, hit);
    return hit.value;
}

export function put(key: string, value: string): void {
    initIfNeeded();
    if (map.has(key)) map.delete(key);
    map.set(key, { value, at: Date.now() });
    while (map.size > cap) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
    }
}

export function size(): number {
    return map.size;
}

export function clear(): void {
    map.clear();
}
