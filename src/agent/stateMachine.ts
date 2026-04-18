// Tiny handwritten state machine. We could pull in xstate, but for four
// states and two transitions per state it's cleaner to just spell it out.

export type TriageState =
    | 'received'
    | 'triaging'
    | 'awaiting_tool'
    | 'scoring'
    | 'routed'
    | 'failed';

export interface Event {
    type:
        | 'start'
        | 'tool_requested'
        | 'tool_resolved'
        | 'score_ready'
        | 'finalise'
        | 'error';
    detail?: Record<string, unknown>;
}

export interface Transition {
    from: TriageState;
    on: Event['type'];
    to: TriageState;
}

const transitions: Transition[] = [
    { from: 'received',      on: 'start',          to: 'triaging' },
    { from: 'triaging',      on: 'tool_requested', to: 'awaiting_tool' },
    { from: 'triaging',      on: 'score_ready',    to: 'scoring' },
    { from: 'triaging',      on: 'error',          to: 'failed' },
    { from: 'awaiting_tool', on: 'tool_resolved',  to: 'triaging' },
    { from: 'awaiting_tool', on: 'error',          to: 'failed' },
    { from: 'scoring',       on: 'finalise',       to: 'routed' },
    { from: 'scoring',       on: 'error',          to: 'failed' },
];

export class StateMachine {
    private current: TriageState;
    private readonly history: { state: TriageState; at: number; event?: Event['type'] }[] = [];

    constructor(initial: TriageState = 'received') {
        this.current = initial;
        this.history.push({ state: initial, at: Date.now() });
    }

    get state(): TriageState {
        return this.current;
    }

    get trace(): ReadonlyArray<{ state: TriageState; at: number; event?: Event['type'] }> {
        return this.history;
    }

    send(event: Event): TriageState {
        const hit = transitions.find(t => t.from === this.current && t.on === event.type);
        if (!hit) {
            throw new Error(`illegal transition: ${this.current} -> (${event.type})`);
        }
        this.current = hit.to;
        this.history.push({ state: this.current, at: Date.now(), event: event.type });
        return this.current;
    }

    isTerminal(): boolean {
        return this.current === 'routed' || this.current === 'failed';
    }
}
