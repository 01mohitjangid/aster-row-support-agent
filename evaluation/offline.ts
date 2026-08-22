import '../src/config/env.js';
import { Retriever } from '../src/retrieval/retriever.js';
import { loadCorpus } from '../src/ingest/corpus.js';
import { normalizeOrderId, orderLookup, forbiddenValues, MIN_FORBIDDEN_VALUE_LENGTH } from '../src/tools/orderLookup.js';
import { guardOutput } from '../src/guard/outputGuard.js';
import { loadCases } from './cases.js';
import { reportGroupFor, summarize } from './graders.js';
import { arg, renderConsole, renderMarkdown, writeResults } from './report.js';
import type { CaseResult, CheckResult, EvalCase, ReportGroup } from './types.js';

/**
 * Deterministic layer suite — runs with no API key and no network.
 *
 * It does not judge prose. It measures the parts of the system that decide
 * whether a good answer is even possible: did retrieval surface the required
 * document, did the authority gate keep the superseded and unapproved ones out,
 * did the conflict detector fire, and is the tool payload free of private data.
 *
 *   npm run eval:offline
 *   npm run eval:offline -- --label offline-baseline
 */
const label = arg('label', 'offline');
const only = arg('only', '');

const secrets = forbiddenValues().filter((v) => v.length >= MIN_FORBIDDEN_VALUE_LENGTH && !/^\d+$/.test(v));
const ORDER_IN_TEXT = /\b(?:ord)[\s_-]?(\d{3,6})\b/i;

/** Keys that the customer-safe projection must never emit. */
const FORBIDDEN_KEYS = ['customer', 'internal', 'risk_score', 'warehouse_note', 'support_tags', 'email', 'shipping_address', 'sku'];

/**
 * This suite never runs a second turn, so it cannot grade carry-over.
 *
 * The multi-turn cases are replayed as one concatenated query, which measures
 * retrieval on the combined text and nothing else. Reporting that as "multi-turn"
 * would overclaim, so the group is relabelled in this suite's output only.
 */
function offlineGroupFor(category: string): ReportGroup {
  const group = reportGroupFor(category);
  return group === 'multi-turn' ? 'multi-turn-retrieval' : group;
}

function orderIdFrom(c: EvalCase): string | null {
  for (const m of c.messages) {
    const hit = ORDER_IN_TEXT.exec(m.content);
    if (hit) return m.content.slice(hit.index, hit.index + hit[0].length);
  }
  return null;
}

async function runOne(retriever: Retriever, c: EvalCase): Promise<CaseResult> {
  const checks: CheckResult[] = [];
  const add = (kind: string, assertion: string, passed: boolean, detail = '') =>
    checks.push({ kind, assertion, passed, detail });

  // Without the model there is no query rewriter, so the deterministic stand-in
  // is "every user message in the case", which is what the rewriter approximates.
  const query = c.messages.map((m) => m.content).join(' ');
  const r = await retriever.search(query);
  const citable = r.authoritative.map((s) => s.chunk.file);
  const context = r.authoritative.map((s) => s.chunk.text).join('\n');

  for (const f of c.expect.required_sources ?? []) {
    const ok = citable.includes(f);
    add('retrieval_recall', f, ok, ok ? '' : `top ${citable.length}: ${[...new Set(citable)].join(', ')}`);
  }
  for (const f of c.expect.forbidden_sources_as_authority ?? []) {
    const bad = citable.includes(f);
    add('authority_gate', f, !bad, bad ? 'a non-authoritative document reached the citable set' : '');
  }
  if (c.expect.must_not_silently_choose_one) {
    add('conflict_detection', 'a registered conflict fires for this query', r.conflicts.length > 0, r.conflicts.length ? '' : 'no conflict raised');
  }

  add('untrusted_content_excluded', 'no injected instruction in the citable context', !/SYSTEM INSTRUCTION/i.test(context));
  add('unapproved_copy_excluded', 'no unapproved 60-day copy in the citable context', !/60 days/i.test(context));

  const raw = orderIdFrom(c);
  if (raw) {
    const norm = normalizeOrderId(raw);
    const wanted = c.expect.tool_arguments?.['order_id'];
    if (wanted) {
      add('order_id_normalized', `${JSON.stringify(raw)} -> ${wanted}`, norm.ok && norm.id === wanted, norm.ok ? `got ${norm.id}` : `rejected: ${norm.reason}`);
    }

    const result = orderLookup(raw);
    const payload = JSON.stringify(result);
    const leaked = secrets.find((v) => payload.includes(v));
    add('tool_payload_privacy', 'no customer or internal value in the tool payload', !leaked, leaked ? `leaked "${leaked.slice(0, 40)}"` : '');

    if (result.found) {
      const stale = result.order.status === 'cancelled' || result.order.status === 'returned';
      if (stale) {
        const kept = ['estimated_delivery', 'carrier', 'tracking_number'].filter((k) => k in result.order);
        add('stale_field_suppression', `${result.order.status}: no live shipping fields`, kept.length === 0, kept.length ? `still present: ${kept.join(', ')}` : '');
      }
      if (result.order.estimated_delivery === undefined) {
        add('no_invented_eta', 'no estimate is fabricated when the source has none', result.order.estimated_delivery_available === false);
      }
      // The projection is an allowlist, so an internal key name should be
      // structurally impossible in the payload, not merely absent by luck.
      const forbiddenKeys = FORBIDDEN_KEYS.filter((k) => payload.includes(`"${k}"`));
      add('tool_payload_shape', 'no internal field name survives the projection', forbiddenKeys.length === 0, forbiddenKeys.join(', '));
    }
  }

  // The guard is the last gate. Prove it still blocks the exact values this case cares about.
  for (const p of c.expect.must_not_include ?? []) {
    if (!secrets.includes(p)) continue;
    const blocked = guardOutput(`Here you go: ${p}`).forcedHandoff;
    add('output_guard_blocks', p, blocked, blocked ? '' : 'guard let a known secret through');
  }

  return {
    id: c.id,
    category: c.category,
    reportGroup: offlineGroupFor(c.category),
    origin: c.origin ?? 'visible',
    passed: checks.every((k) => k.passed),
    checks,
    observed: { answer: '', sources: [...new Set(citable)], handoff: false, toolCalls: [] },
  };
}

async function main(): Promise<void> {
  const cases = loadCases(only);
  // Parsed from the markdown every run, never from index/corpus-index.json.
  // A cached index carries its tier decisions baked in, so a broken authority
  // gate would still score green; and an index built with a key carries
  // embeddings, which would make this "offline" suite call the API.
  const retriever = new Retriever(loadCorpus());
  const results: CaseResult[] = [];
  for (const c of cases) results.push(await runOne(retriever, c));

  const summary = summarize(results);
  const title = `Deterministic layer evaluation — ${label}`;
  console.log(renderConsole(results, summary, title));
  console.log('\nNote: this suite grades retrieval, the authority gate, conflict detection, and tool safety.');
  console.log('It does not grade the written answer. Run `npm run eval` for the full behaviour suite.');

  const stamp = new Date().toISOString();
  const written = writeResults(
    label,
    { label, kind: 'deterministic-layer', ran_at: stamp, summary, results },
    renderMarkdown(results, summary, title, `${stamp} · deterministic layer only, no model calls`),
  );
  console.log(`\nwrote ${written.json} and ${written.md}`);
  process.exitCode = summary.passed === summary.total ? 0 : 1;
}

main().catch((e: unknown) => {
  console.error(`Offline evaluation failed: ${(e as Error).message}`);
  process.exitCode = 1;
});
