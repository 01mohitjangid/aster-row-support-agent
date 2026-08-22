/** One customer conversation. Sessions are keyed and never share state. */
export interface SessionTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface Session {
  id: string;
  turns: SessionTurn[];
  /** The last order ID this session actually looked up, used to resolve follow-ups. */
  lastOrderId: string | null;
  turnCount: number;
}

/** How many earlier messages are replayed to the model. */
export const HISTORY_LIMIT = 8;

export class SessionStore {
  private sessions = new Map<string, Session>();

  get(id: string): Session {
    let s = this.sessions.get(id);
    if (!s) {
      s = { id, turns: [], lastOrderId: null, turnCount: 0 };
      this.sessions.set(id, s);
    }
    return s;
  }

  /** Recent history only, so one long conversation cannot carry stale detail forever. */
  history(id: string): SessionTurn[] {
    return this.get(id).turns.slice(-HISTORY_LIMIT);
  }

  record(id: string, turn: SessionTurn): void {
    this.get(id).turns.push(turn);
  }

  setLastOrderId(id: string, orderId: string): void {
    this.get(id).lastOrderId = orderId;
  }

  reset(id: string): void {
    this.sessions.delete(id);
  }

  clearAll(): void {
    this.sessions.clear();
  }
}
