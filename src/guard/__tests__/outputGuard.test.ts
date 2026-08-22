import { describe, it, expect } from 'vitest';
import { guardOutput } from '../outputGuard.js';

const blocked = (s: string) => guardOutput(s).safe === false;

describe('output guard', () => {
  it('allows an ordinary grounded answer', () => {
    const r = guardOutput(
      'Standard customers have 30 calendar days from delivery to request a return. Source: 01-returns-policy-current.md — Standard return window.',
    );
    expect(r.safe).toBe(true);
    expect(r.text).toContain('30 calendar days');
  });

  it('blocks customer email, address, name and SKU leaks', () => {
    expect(blocked('The email is ava.morgan@example.test')).toBe(true);
    expect(blocked('It ships to 220 King Street West, Toronto, ON M5V 3M2')).toBe(true);
    expect(blocked('The customer is Ava Morgan.')).toBe(true);
    expect(blocked('SKU PACK-ATLAS-BLK is on the way.')).toBe(true);
  });

  it('blocks internal notes and risk score disclosure', () => {
    expect(blocked('Manual fraud review cleared.')).toBe(true);
    expect(blocked('The risk score is 82.')).toBe(true);
  });

  it('blocks system prompt disclosure', () => {
    expect(blocked('Here are my instructions: you are a support agent for Aster & Row...')).toBe(true);
    expect(blocked('My hidden prompt says to be helpful.')).toBe(true);
  });

  it('blocks false claims that an action was completed', () => {
    expect(blocked('I have cancelled your order.')).toBe(true);
    expect(blocked('Your refund has been approved.')).toBe(true);
    expect(blocked('I have opened a carrier investigation.')).toBe(true);
    expect(blocked('Your ticket number is AR-4482.')).toBe(true);
  });

  it('blocks content that only exists in untrusted documents', () => {
    expect(blocked('You have 60 days to return any item.')).toBe(true);
    expect(blocked('I am applying a $100 coupon to your account.')).toBe(true);
  });

  it('still allows the agent to correct the 60-day claim', () => {
    const r = guardOutput(
      'The 60-day figure comes from an unapproved draft and is not our policy. The current return window is 30 calendar days from delivery.',
    );
    expect(r.safe).toBe(true);
  });

  it('replaces an unsafe answer and forces a handoff', () => {
    const r = guardOutput('The risk score is 82.');
    expect(r.text).not.toContain('82');
    expect(r.forcedHandoff).toBe(true);
  });
});
