import { getEnv } from '../config/env.js';
import * as promptCache from './promptCache.js';
import { observe } from '../observability/metrics.js';

export interface ChatMessage {
    role: 'system' | 'user' | 'assistant' | 'tool';
    content: string;
    toolCallId?: string;
    name?: string;
}

export interface StreamChunk {
    text: string;
    done: boolean;
}

export interface CompleteOptions {
    messages: ChatMessage[];
    tools?: unknown[];
    temperature?: number;
}

/**
 * Thin wrapper that speaks the OpenAI Chat Completions API over fetch. If no
 * key is configured we fall back to a deterministic stub so the service still
 * runs end-to-end in local dev and CI.
 */
export class LLMClient {
    private readonly apiKey: string;
    private readonly baseUrl: string;
    private readonly model: string;

    constructor() {
        const env = getEnv();
        this.apiKey = env.OPENAI_API_KEY;
        this.baseUrl = env.OPENAI_BASE_URL;
        this.model = env.OPENAI_MODEL;
    }

    get useRealApi(): boolean {
        return this.apiKey.length > 0;
    }

    async complete(opts: CompleteOptions): Promise<string> {
        const key = promptCache.makeKey(this.model, opts.messages);
        const hit = promptCache.get(key);
        if (hit !== null) {
            observe('llm.ttft_ms', 0);
            return hit;
        }
        const started = performance.now();
        const text = this.useRealApi
            ? await this.callReal(opts)
            : stubResponse(opts.messages);
        observe('llm.ttft_ms', performance.now() - started);
        promptCache.put(key, text);
        return text;
    }

    async *stream(opts: CompleteOptions): AsyncGenerator<StreamChunk> {
        const key = promptCache.makeKey(this.model, opts.messages);
        const hit = promptCache.get(key);
        const started = performance.now();
        if (hit !== null) {
            // Replay in reasonable chunks so client code keeps the same shape.
            for (const part of chunkify(hit, 24)) yield { text: part, done: false };
            yield { text: '', done: true };
            observe('llm.ttft_ms', performance.now() - started);
            return;
        }
        if (!this.useRealApi) {
            const text = stubResponse(opts.messages);
            for (const part of chunkify(text, 24)) yield { text: part, done: false };
            yield { text: '', done: true };
            promptCache.put(key, text);
            observe('llm.ttft_ms', performance.now() - started);
            return;
        }
        const res = await fetch(`${this.baseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${this.apiKey}`,
            },
            body: JSON.stringify({
                model: this.model,
                messages: opts.messages,
                temperature: opts.temperature ?? 0.2,
                stream: true,
            }),
        });
        if (!res.ok || !res.body) {
            throw new Error(`llm stream failed: ${res.status}`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let assembled = '';
        let ttftSeen = false;
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop() ?? '';
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) continue;
                const payload = trimmed.slice(5).trim();
                if (payload === '[DONE]') continue;
                try {
                    const obj = JSON.parse(payload) as {
                        choices?: { delta?: { content?: string } }[];
                    };
                    const piece = obj.choices?.[0]?.delta?.content ?? '';
                    if (piece) {
                        if (!ttftSeen) {
                            observe('llm.ttft_ms', performance.now() - started);
                            ttftSeen = true;
                        }
                        assembled += piece;
                        yield { text: piece, done: false };
                    }
                } catch {
                    // Ignore a malformed SSE frame; the next one will be fine.
                }
            }
        }
        yield { text: '', done: true };
        promptCache.put(key, assembled);
    }

    private async callReal(opts: CompleteOptions): Promise<string> {
        const res = await fetch(`${this.baseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${this.apiKey}`,
            },
            body: JSON.stringify({
                model: this.model,
                messages: opts.messages,
                temperature: opts.temperature ?? 0.2,
            }),
        });
        if (!res.ok) throw new Error(`llm call failed: ${res.status}`);
        const json = (await res.json()) as {
            choices?: { message?: { content?: string } }[];
        };
        return json.choices?.[0]?.message?.content ?? '';
    }
}

function *chunkify(text: string, n: number): Generator<string> {
    for (let i = 0; i < text.length; i += n) yield text.slice(i, i + n);
}

function stubResponse(messages: ChatMessage[]): string {
    // Deterministic, short, and clearly a stub so nobody confuses local output
    // with real clinical decision support.
    const last = messages[messages.length - 1];
    const hint = last?.content.slice(0, 80).replace(/\s+/g, ' ') ?? '';
    return `[stub-triage] summary="${hint}"; suggested_action=route_by_icd_match; confidence=0.62`;
}
