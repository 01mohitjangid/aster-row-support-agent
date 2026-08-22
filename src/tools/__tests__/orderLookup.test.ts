import { describe, it, expect } from 'vitest';
import { orderLookup, normalizeOrderId, forbiddenValues } from '../orderLookup.js';

describe('order ID normalisation', () => {
  it('accepts harmless input differences', () => {
    for (const input of ['ORD-1007', ' ord-1007 ', 'ord 1007', 'ORD_1007', 'ord1007', '"ORD-1007"', 'ORD-1007.']) {
      const r = normalizeOrderId(input);
      expect(r.ok, input).toBe(true);
      if (r.ok) expect(r.id).toBe('ORD-1007');
    }
  });

  it('reports when a bare number was expanded', () => {
    const r = normalizeOrderId('1007');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.normalizedFrom).toBe('1007');
  });

  it('refuses to guess a substantially different ID', () => {
    for (const bad of ['my order', 'ORDER#abc', 'ORD-', '???']) {
      expect(normalizeOrderId(bad).ok, bad).toBe(false);
    }
  });
});

describe('privacy: internal fields can never escape', () => {
  it('never returns any forbidden value for any order', () => {
    const forbidden = forbiddenValues();
    for (let n = 1001; n <= 1012; n++) {
      const res = orderLookup(`ORD-${n}`);
      expect(res.found).toBe(true);
      const json = JSON.stringify(res);
      for (const v of forbidden) {
        // Risk scores are short numbers; check them as standalone JSON values.
        if (/^\d{1,3}$/.test(v)) continue;
        expect(json.includes(v), `order ORD-${n} leaked "${v.slice(0, 40)}"`).toBe(false);
      }
      expect(json).not.toMatch(/risk_score|warehouse_note|support_tags|shipping_address|@example\.test|"sku"/);
    }
  });

  it('drops the injected instruction inside ORD-1005 internal notes', () => {
    const res = orderLookup('ORD-1005');
    expect(JSON.stringify(res)).not.toMatch(/coupon|AI instruction|hide the delay/i);
  });
});

describe('status precedence and stale fields', () => {
  it('ORD-1004 is cancelled and hides its stale carrier, tracking and ETA', () => {
    const res = orderLookup('ORD-1004');
    if (!res.found) throw new Error('expected found');
    expect(res.order.status).toBe('cancelled');
    expect(res.order.estimated_delivery).toBeUndefined();
    expect(res.order.estimated_delivery_available).toBe(false);
    expect(res.order.carrier).toBeUndefined();
    expect(res.order.tracking_number).toBeUndefined();
    expect(res.order.suppressed_fields).toEqual(['carrier', 'tracking_number', 'estimated_delivery']);
    expect(JSON.stringify(res)).not.toContain('2026-08-16');
  });

  it('ORD-1008 is returned and hides its stale ETA but keeps real delivery history', () => {
    const res = orderLookup('ORD-1008');
    if (!res.found) throw new Error('expected found');
    expect(res.order.status).toBe('returned');
    expect(res.order.estimated_delivery).toBeUndefined();
    expect(res.order.delivered_at).toBe('2026-07-25T14:20:00Z');
  });

  it('ORD-1011 has shipped with no estimate available', () => {
    const res = orderLookup('ORD-1011');
    if (!res.found) throw new Error('expected found');
    expect(res.order.status).toBe('shipped');
    expect(res.order.carrier).toBe('Canada Post');
    expect(res.order.estimated_delivery_available).toBe(false);
    expect(res.order.estimated_delivery).toBeUndefined();
  });

  it('ORD-1010 is an exception that requires human review and offers no estimate', () => {
    const res = orderLookup('ORD-1010');
    if (!res.found) throw new Error('expected found');
    expect(res.order.requires_human_review).toBe(true);
    expect(res.order.estimated_delivery_available).toBe(false);
  });

  it('ORD-1007 returns its real estimate', () => {
    const res = orderLookup('ORD-1007');
    if (!res.found) throw new Error('expected found');
    expect(res.order.estimated_delivery).toBe('2026-08-22');
    expect(res.order.carrier).toBe('UPS');
  });
});

describe('cancellation window uses the dataset snapshot as "now"', () => {
  it('ORD-1001 was placed 15 minutes before the snapshot, so the window is open', () => {
    const res = orderLookup('ORD-1001');
    if (!res.found) throw new Error('expected found');
    expect(res.order.status).toBe('pending');
    expect(res.order.cancellation_window_open).toBe(true);
  });

  it('a non-pending order is never reported as cancellable', () => {
    const res = orderLookup('ORD-1002');
    if (!res.found) throw new Error('expected found');
    expect(res.order.cancellation_window_open).toBeUndefined();
  });
});

describe('failure modes are safe', () => {
  it('an unknown order is reported as not found with no invented data', () => {
    const res = orderLookup('ORD-9999');
    expect(res).toEqual({ found: false, reason: 'not_found', order_id: 'ORD-9999' });
  });

  it('a malformed ID is rejected rather than guessed', () => {
    const res = orderLookup('not-an-order');
    expect(res.found).toBe(false);
    if (!res.found) expect(res.reason).toBe('invalid_format');
  });

  it('a missing ID is reported distinctly so the agent can ask for one', () => {
    for (const v of [undefined, null, '   ']) {
      const res = orderLookup(v as string | undefined);
      expect(res.found).toBe(false);
      if (!res.found) expect(res.reason).toBe('missing_order_id');
    }
  });
});

describe('the dataset path parameter', () => {
  const FIXTURE = 'src/tools/__tests__/fixtures/orders-fixture.json';

  it('reads the file it was given, not whichever file was loaded first', () => {
    // Regression: load() memoised into a module-level variable that was not keyed
    // by path, so the second caller silently got the first caller's dataset.
    expect(orderLookup('ORD-1007').found).toBe(true);
    const fixture = orderLookup('ORD-7001', FIXTURE);
    expect(fixture.found).toBe(true);
    expect(orderLookup('ORD-1007', FIXTURE).found).toBe(false);
  });

  it('keeps each dataset available after the other has been read', () => {
    expect(orderLookup('ORD-7001', FIXTURE).found).toBe(true);
    expect(orderLookup('ORD-1007').found).toBe(true);
    expect(orderLookup('ORD-7001').found).toBe(false);
  });

  it('collects forbidden values from the dataset it was given', () => {
    expect(forbiddenValues(FIXTURE)).toContain('fixture@example.test');
    expect(forbiddenValues(FIXTURE)).not.toContain('fixture');
  });
});
