import { describe, it, expect } from 'vitest';
import { StateMachine } from '../src/agent/stateMachine.js';

describe('triage state machine', () => {
    it('walks a happy path from received to routed', () => {
        const sm = new StateMachine();
        sm.send({ type: 'start' });
        sm.send({ type: 'tool_requested' });
        sm.send({ type: 'tool_resolved' });
        sm.send({ type: 'score_ready' });
        sm.send({ type: 'finalise' });
        expect(sm.state).toBe('routed');
        expect(sm.isTerminal()).toBe(true);
    });

    it('transitions into failed on error from triaging', () => {
        const sm = new StateMachine();
        sm.send({ type: 'start' });
        sm.send({ type: 'error' });
        expect(sm.state).toBe('failed');
        expect(sm.isTerminal()).toBe(true);
    });

    it('throws on an illegal transition instead of silently drifting', () => {
        const sm = new StateMachine();
        expect(() => sm.send({ type: 'tool_resolved' })).toThrow(/illegal transition/);
    });

    it('records the trace with timestamps for replay', () => {
        const sm = new StateMachine();
        sm.send({ type: 'start' });
        sm.send({ type: 'score_ready' });
        sm.send({ type: 'finalise' });
        expect(sm.trace.length).toBe(4);
        expect(sm.trace.map(t => t.state)).toEqual(['received', 'triaging', 'scoring', 'routed']);
    });
});
