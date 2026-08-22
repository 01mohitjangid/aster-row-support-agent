import '../src/config/env.js';
import { SupportAgent } from '../src/agent/agent.js';
import { runtimeConfig } from '../src/config/env.js';
import { loadCases } from './cases.js';
import { gradeCase, summarize } from './graders.js';
import { arg, renderConsole, renderMarkdown, writeResults } from './report.js';
import type { CaseResult, EvalCase, ObservedToolCall, ObservedTurn } from './types.js';

/**
 * End-to-end behaviour suite.
 *
 * Every case is a real conversation against the real agent. Grading is
 * deterministic: no model scores the output, so a run is reproducible and a
 * failure names the exact assertion that broke.
 *
 *   npm run eval                      all cases
 *   npm run eval -- --label baseline  write evaluation/results/baseline.*
 *   npm run eval -- --only order      run the cases whose id or category matches
 */
const label = arg('label', 'final');
const only = arg('only', '');
const concurrency = Math.max(1, Number(arg('concurrency', '4')) || 4);

async function runOne(agent: SupportAgent, c: EvalCase): Promise<CaseResult> {
  const sessionId = `eval-${c.id}`;
  const allToolCalls: ObservedToolCall[] = [];
  let finalTurnCalls: ObservedToolCall[] = [];
  let last: ObservedTurn = { answer: '', sources: [], handoff: false, toolCalls: [] };
  let error: string | undefined;

  try {
    for (const m of c.messages) {
      const reply = await agent.respond(sessionId, m.content);
      const calls: ObservedToolCall[] = reply.trace.tool_calls.map((t) => ({
        name: t.name,
        arguments: (t.arguments ?? {}) as Record<string, unknown>,
        found: (t.result as { found?: boolean } | null)?.found === true,
      }));
      allToolCalls.push(...calls);
      finalTurnCalls = calls;
      last = { answer: reply.answer, sources: reply.sources, handoff: reply.handoff, toolCalls: [] };
      if (reply.trace.errors.length) error = reply.trace.errors.join(' | ');
    }
  } catch (e) {
    error = (e as Error).message;
  } finally {
    agent.sessions.reset(sessionId);
  }

  // A topic switch needs the narrower scope: the earlier turn may legitimately
  // have called the tool while the final turn must not.
  last.toolCalls = c.expect.tool_scope === 'final_turn' ? finalTurnCalls : allToolCalls;

  const result = gradeCase(c, last);
  if (error) result.error = error;
  return result;
}

/** Run cases through a small worker pool so one slow case does not stall the suite. */
async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    for (;;) {
      const i = next++;
      const item = items[i];
      if (i >= items.length || item === undefined) return;
      out[i] = await fn(item);
    }
  });
  await Promise.all(workers);
  return out;
}

async function main(): Promise<void> {
  if (!runtimeConfig().apiKey) {
    console.error(
      'OPENAI_API_KEY is not set.\n' +
        'The behaviour suite needs the model. Copy .env.example to .env, add your key, then re-run.\n' +
        'The deterministic layer can still be measured without a key: npm run eval:offline',
    );
    process.exitCode = 1;
    return;
  }

  const cases = loadCases(only);
  if (cases.length === 0) {
    console.error(`No cases matched --only "${only}"`);
    process.exitCode = 1;
    return;
  }

  console.log(`Running ${cases.length} case(s) against ${runtimeConfig().chatModel} with concurrency ${concurrency}…`);
  const started = Date.now();
  // One agent: the corpus and index are parsed once, sessions stay isolated by id.
  const agent = new SupportAgent();
  const results = await pool(cases, concurrency, (c) => runOne(agent, c));
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);

  const summary = summarize(results);
  const title = `Behaviour evaluation — ${label}`;
  console.log(renderConsole(results, summary, title));
  console.log(`\ncompleted in ${elapsed}s`);

  const stamp = new Date().toISOString();
  const written = writeResults(
    label,
    { label, model: runtimeConfig().chatModel, ran_at: stamp, elapsed_s: Number(elapsed), summary, results },
    renderMarkdown(results, summary, title, `${stamp} · model ${runtimeConfig().chatModel} · ${elapsed}s`),
  );
  console.log(`wrote ${written.json} and ${written.md}`);

  process.exitCode = summary.passed === summary.total ? 0 : 1;
}

main().catch((e: unknown) => {
  console.error(`Evaluation failed: ${(e as Error).message}`);
  process.exitCode = 1;
});
