import { readFileSync } from 'node:fs';
import type { EvalCase } from './types.js';

export const VISIBLE_PATH = 'evaluation/visible-cases.json';
export const OWN_PATH = 'evaluation/own-cases.json';

function read(path: string, origin: 'visible' | 'own'): EvalCase[] {
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { cases?: EvalCase[] };
  return (parsed.cases ?? []).map((c) => ({ ...c, origin }));
}

/**
 * The supplied cases plus our own.
 *
 * `visible-cases.json` is read exactly as delivered and is never edited; the
 * mapping from its concept wording to a testable rule lives in matchers.ts.
 */
export function loadCases(filter?: string): EvalCase[] {
  const all = [...read(VISIBLE_PATH, 'visible'), ...read(OWN_PATH, 'own')];
  return filter ? all.filter((c) => c.id.includes(filter) || c.category.includes(filter)) : all;
}
