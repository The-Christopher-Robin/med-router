import { describe, it, expect } from 'vitest';
import * as promptCache from '../src/agent/promptCache.js';

describe('prompt cache', () => {
    it('stores and retrieves by model+messages hash', () => {
        promptCache.clear();
        const k = promptCache.makeKey('m1', [{ role: 'user', content: 'hello' }]);
        expect(promptCache.get(k)).toBeNull();
        promptCache.put(k, 'hi there');
        expect(promptCache.get(k)).toBe('hi there');
    });

    it('produces different keys for different models', () => {
        const a = promptCache.makeKey('m1', [{ role: 'user', content: 'q' }]);
        const b = promptCache.makeKey('m2', [{ role: 'user', content: 'q' }]);
        expect(a).not.toBe(b);
    });

    it('treats identical messages as the same key regardless of insertion time', () => {
        const a = promptCache.makeKey('m', [{ role: 'user', content: 'q' }]);
        const b = promptCache.makeKey('m', [{ role: 'user', content: 'q' }]);
        expect(a).toBe(b);
    });
});
