import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import websocket from '@fastify/websocket';
import { logger } from '../observability/logger.js';

// Per-tenant subscriber set. Using Set instead of an array so removal is O(1)
// when a client hangs up mid-stream.
const subscribers = new Map<string, Set<WebSocket>>();

export function broadcastRouting(tenantSlug: string, payload: unknown): number {
    const set = subscribers.get(tenantSlug);
    if (!set || set.size === 0) return 0;
    const frame = JSON.stringify(payload);
    let sent = 0;
    for (const sock of set) {
        if (sock.readyState === sock.OPEN) {
            try {
                sock.send(frame);
                sent += 1;
            } catch (err) {
                logger.warn({ err, tenantSlug }, 'ws send failed, dropping subscriber');
                set.delete(sock);
            }
        }
    }
    return sent;
}

export async function registerStreamRoutes(app: FastifyInstance): Promise<void> {
    await app.register(websocket);

    app.get('/v1/stream', { websocket: true }, (socket, req) => {
        const tenant = (req.headers['x-tenant-id'] as string | undefined)?.trim();
        if (!tenant) {
            socket.send(JSON.stringify({ type: 'error', error: 'missing_tenant' }));
            socket.close(1008, 'missing_tenant');
            return;
        }

        let bucket = subscribers.get(tenant);
        if (!bucket) {
            bucket = new Set();
            subscribers.set(tenant, bucket);
        }
        bucket.add(socket);

        socket.send(JSON.stringify({ type: 'subscribed', tenant, at: new Date().toISOString() }));
        logger.info({ tenant, subscribers: bucket.size }, 'ws subscriber joined');

        // Keep-alive ping. ECS/ALB idle timeout will sever anything quieter
        // than ~30s, so we send every 20s to stay under that.
        const pingInterval = setInterval(() => {
            if (socket.readyState === socket.OPEN) {
                try { socket.ping(); } catch { /* will trigger close on next tick */ }
            }
        }, 20_000);

        socket.on('close', () => {
            clearInterval(pingInterval);
            bucket!.delete(socket);
            if (bucket!.size === 0) subscribers.delete(tenant);
        });
    });
}

// Exposed only for tests that need to reset state between cases.
export function _resetSubscribers(): void {
    subscribers.clear();
}
