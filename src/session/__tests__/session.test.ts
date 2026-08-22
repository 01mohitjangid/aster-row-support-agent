import { describe, it, expect } from 'vitest';
import { SessionStore, HISTORY_LIMIT } from '../session.js';

describe('SessionStore', () => {
  it('keeps two sessions completely separate', () => {
    const s = new SessionStore();
    s.record('a', { role: 'user', content: 'about ORD-1007' });
    s.setLastOrderId('a', 'ORD-1007');
    expect(s.history('b')).toEqual([]);
    expect(s.get('b').lastOrderId).toBeNull();
  });

  it('does not carry an unbounded history forever', () => {
    const s = new SessionStore();
    for (let i = 0; i < HISTORY_LIMIT + 6; i++) s.record('a', { role: 'user', content: `m${i}` });
    expect(s.history('a')).toHaveLength(HISTORY_LIMIT);
    expect(s.history('a')[0]!.content).not.toBe('m0');
  });

  it('remembers the last order id so a follow-up can resolve it', () => {
    const s = new SessionStore();
    s.setLastOrderId('a', 'ORD-1007');
    expect(s.get('a').lastOrderId).toBe('ORD-1007');
  });

  it('forgets everything on reset', () => {
    const s = new SessionStore();
    s.record('a', { role: 'user', content: 'hi' });
    s.setLastOrderId('a', 'ORD-1007');
    s.reset('a');
    expect(s.history('a')).toEqual([]);
    expect(s.get('a').lastOrderId).toBeNull();
  });
});
