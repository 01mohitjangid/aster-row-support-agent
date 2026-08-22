import { appendFileSync, mkdirSync } from 'node:fs';

export interface Trace {
  session_id: string;
  turn: number;
  user_message: string;
  history_used: Array<{ role: string; content: string }>;
  rewritten_query: string | null;
  retrieval: {
    used_embeddings: boolean;
    citable: Array<{ source: string; score: number; bm25: number; vector: number }>;
    not_citable: Array<{ source: string; reason: string }>;
    conflicts: string[];
  } | null;
  tool_calls: Array<{ name: string; arguments: unknown; result: unknown }>;
  final_answer: string;
  sources: string[];
  handoff: boolean;
  handoff_reason: string;
  guard: { safe: boolean; violations: Array<{ rule: string; detail: string }> };
  errors: string[];
  latency_ms: number;
}

const LOG_DIR = 'logs';
const LOG_FILE = `${LOG_DIR}/traces.jsonl`;

/** Append one structured trace line. Only sanitised tool output ever reaches this. */
export function writeTrace(t: Trace): void {
  try {
    mkdirSync(LOG_DIR, { recursive: true });
    appendFileSync(LOG_FILE, JSON.stringify(t) + '\n', 'utf8');
  } catch {
    // Logging must never break a customer conversation.
  }
}

export function formatTrace(t: Trace): string {
  const lines: string[] = [];
  lines.push(`─── trace  session=${t.session_id}  turn=${t.turn}  ${t.latency_ms}ms`);
  lines.push(`user            : ${t.user_message}`);
  if (t.history_used.length) lines.push(`history         : ${t.history_used.length} earlier message(s)`);
  if (t.rewritten_query && t.rewritten_query !== t.user_message) {
    lines.push(`rewritten query : ${t.rewritten_query}`);
  }
  if (t.retrieval) {
    lines.push(`retrieval       : embeddings=${t.retrieval.used_embeddings}`);
    for (const c of t.retrieval.citable) {
      lines.push(`   citable      ${c.score.toFixed(4)}  bm25=${c.bm25}  vec=${c.vector}  ${c.source}`);
    }
    for (const c of t.retrieval.not_citable) {
      lines.push(`   excluded     ${c.source}  (${c.reason})`);
    }
    for (const c of t.retrieval.conflicts) lines.push(`   CONFLICT     ${c}`);
  } else {
    lines.push('retrieval       : skipped');
  }
  for (const tc of t.tool_calls) {
    lines.push(`tool call       : ${tc.name}(${JSON.stringify(tc.arguments)})`);
    lines.push(`tool result     : ${JSON.stringify(tc.result)}`);
  }
  lines.push(`guard           : safe=${t.guard.safe}${t.guard.violations.length ? ' violations=' + t.guard.violations.map((v) => v.rule).join(',') : ''}`);
  lines.push(`handoff         : ${t.handoff}${t.handoff_reason ? ' — ' + t.handoff_reason : ''}`);
  lines.push(`sources         : ${t.sources.join(' | ') || '(none)'}`);
  if (t.errors.length) lines.push(`errors          : ${t.errors.join(' | ')}`);
  lines.push('───');
  return lines.join('\n');
}
