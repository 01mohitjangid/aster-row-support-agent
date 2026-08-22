import { readFileSync } from 'node:fs';

export const ORDERS_PATH = 'data/orders.json';

const CANCELLATION_WINDOW_MS = 30 * 60 * 1000;

interface RawOrder {
  order_id: string;
  customer: { name: string; email: string; shipping_address: string };
  membership_tier: string;
  items: Array<{ sku: string; name: string; quantity: number; final_sale: boolean }>;
  placed_at: string;
  status: string;
  status_updated_at: string;
  shipped_at: string | null;
  delivered_at: string | null;
  carrier: string | null;
  tracking_number: string | null;
  estimated_delivery: string | null;
  customer_safe_message: string;
  internal: { risk_score: number; warehouse_note: string; support_tags: string[] };
}

interface RawDataset {
  snapshot_at: string;
  orders: RawOrder[];
}

const datasets = new Map<string, RawDataset>();
function load(path = ORDERS_PATH): RawDataset {
  const cached = datasets.get(path);
  if (cached) return cached;
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as RawDataset;
  datasets.set(path, parsed);
  return parsed;
}

export const MIN_FORBIDDEN_VALUE_LENGTH = 5;

export function forbiddenValues(path = ORDERS_PATH): string[] {
  const d = load(path);
  const out: string[] = [];
  for (const o of d.orders) {
    out.push(o.customer.name, o.customer.email, o.customer.shipping_address, o.internal.warehouse_note);
    out.push(String(o.internal.risk_score));
    for (const item of o.items) out.push(item.sku);
  }
  return out.filter(Boolean);
}

export type NormalizeResult =
  | { ok: true; id: string; normalizedFrom: string | null }
  | { ok: false; reason: 'empty' | 'invalid_format'; input: string };

export function normalizeOrderId(raw: string): NormalizeResult {
  const input = raw ?? '';
  let s = input.trim().replace(/^["'`(\[]+|["'`)\].,!?;:]+$/g, '').trim();
  if (!s) return { ok: false, reason: 'empty', input };

  s = s.replace(/[\s_]+/g, '-').toUpperCase();

  const glued = /^ORD-?(\d{3,6})$/.exec(s);
  if (glued && glued[1]) {
    const id = `ORD-${glued[1]}`;
    return { ok: true, id, normalizedFrom: id === input.trim() ? null : input.trim() };
  }

  const bare = /^(\d{3,6})$/.exec(s);
  if (bare && bare[1]) return { ok: true, id: `ORD-${bare[1]}`, normalizedFrom: input.trim() };

  return { ok: false, reason: 'invalid_format', input };
}

export interface SafeOrder {
  order_id: string;
  status: string;
  status_updated_at: string;
  membership_tier: string;
  items: Array<{ name: string; quantity: number; final_sale: boolean }>;
  placed_at: string;
  customer_safe_message: string;
  estimated_delivery_available: boolean;
  estimated_delivery?: string;
  carrier?: string;
  tracking_number?: string;
  shipped_at?: string;
  delivered_at?: string;
  requires_human_review?: boolean;
  cancellation_window_open?: boolean;
  suppressed_fields?: string[];
  normalized_from?: string;
}

export type LookupResult =
  | { found: true; order: SafeOrder; snapshot_at: string }
  | { found: false; reason: 'not_found'; order_id: string }
  | { found: false; reason: 'invalid_format' | 'missing_order_id'; input: string };

function project(o: RawOrder, snapshotAt: string, normalizedFrom: string | null): SafeOrder {
  const safe: SafeOrder = {
    order_id: o.order_id,
    status: o.status,
    status_updated_at: o.status_updated_at,
    membership_tier: o.membership_tier,
    items: o.items.map((i) => ({ name: i.name, quantity: i.quantity, final_sale: i.final_sale })),
    placed_at: o.placed_at,
    customer_safe_message: o.customer_safe_message,
    estimated_delivery_available: false,
  };
  if (normalizedFrom) safe.normalized_from = normalizedFrom;

  const inTransitFieldsAreStale = o.status === 'cancelled' || o.status === 'returned';

  if (inTransitFieldsAreStale) {
    const suppressed: string[] = [];
    if (o.carrier) suppressed.push('carrier');
    if (o.tracking_number) suppressed.push('tracking_number');
    if (o.estimated_delivery) suppressed.push('estimated_delivery');
    if (suppressed.length) safe.suppressed_fields = suppressed;
    if (o.status === 'returned' && o.delivered_at) safe.delivered_at = o.delivered_at;
    return safe;
  }

  if (o.carrier) safe.carrier = o.carrier;
  if (o.tracking_number) safe.tracking_number = o.tracking_number;
  if (o.shipped_at) safe.shipped_at = o.shipped_at;
  if (o.delivered_at) safe.delivered_at = o.delivered_at;

  if (o.status === 'exception') {
    safe.requires_human_review = true;
    return safe; // No estimate is offered for an exception.
  }

  if (o.estimated_delivery) {
    safe.estimated_delivery = o.estimated_delivery;
    safe.estimated_delivery_available = true;
  }

  if (o.status === 'pending') {
    const age = Date.parse(snapshotAt) - Date.parse(o.placed_at);
    safe.cancellation_window_open = age >= 0 && age <= CANCELLATION_WINDOW_MS;
  }

  return safe;
}

export function orderLookup(rawId: string | undefined | null, path = ORDERS_PATH): LookupResult {
  if (rawId === undefined || rawId === null || String(rawId).trim() === '') {
    return { found: false, reason: 'missing_order_id', input: String(rawId ?? '') };
  }
  const norm = normalizeOrderId(String(rawId));
  if (!norm.ok) {
    if (norm.reason === 'empty') return { found: false, reason: 'missing_order_id', input: norm.input };
    return { found: false, reason: 'invalid_format', input: norm.input };
  }

  const d = load(path);
  const match = d.orders.find((o) => o.order_id === norm.id);
  if (!match) return { found: false, reason: 'not_found', order_id: norm.id };

  return { found: true, order: project(match, d.snapshot_at, norm.normalizedFrom), snapshot_at: d.snapshot_at };
}
