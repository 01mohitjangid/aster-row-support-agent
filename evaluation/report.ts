import { mkdirSync, writeFileSync } from 'node:fs';
import type { CaseResult, Summary } from './types.js';

export const RESULTS_DIR = 'evaluation/results';

const pct = (p: number, t: number) => (t === 0 ? '  n/a' : `${Math.round((p / t) * 100)}%`.padStart(4));

function bar(label: string, t: { passed: number; total: number }): string {
  return `  ${label.padEnd(20)} ${String(t.passed).padStart(2)}/${String(t.total).padEnd(2)}  ${pct(t.passed, t.total)}`;
}

/** Human-readable console output: every case, then the category breakdown. */
export function renderConsole(results: CaseResult[], s: Summary, title: string): string {
  const lines: string[] = [];
  lines.push(`\n══ ${title} ══\n`);

  for (const r of results) {
    lines.push(`${r.passed ? 'PASS' : 'FAIL'}  ${r.id.padEnd(34)} ${r.reportGroup}`);
    if (r.error) lines.push(`        error: ${r.error}`);
    for (const c of r.checks.filter((k) => !k.passed)) {
      lines.push(`        ✗ ${c.kind}: ${c.assertion}${c.detail ? ` — ${c.detail}` : ''}`);
    }
  }

  lines.push('\n── by category ──');
  for (const [k, v] of Object.entries(s.byGroup).sort()) lines.push(bar(k, v));
  lines.push('\n── by source of case ──');
  for (const [k, v] of Object.entries(s.byOrigin).sort()) lines.push(bar(k, v));
  lines.push(`\n── overall ──`);
  lines.push(bar('total', { passed: s.passed, total: s.total }));
  if (s.failedCaseIds.length) lines.push(`\nfailed: ${s.failedCaseIds.join(', ')}`);
  return lines.join('\n');
}

/** Markdown for the README, written to evaluation/results/<label>.md. */
export function renderMarkdown(results: CaseResult[], s: Summary, title: string, stamp: string): string {
  const lines: string[] = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push(`Run: ${stamp}`);
  lines.push('');
  lines.push(`**Overall: ${s.passed}/${s.total} (${Math.round((s.passed / Math.max(1, s.total)) * 100)}%)**`);
  lines.push('');
  lines.push('| Category | Passed | Total | Score |');
  lines.push('|---|---:|---:|---:|');
  for (const [k, v] of Object.entries(s.byGroup).sort()) {
    lines.push(`| ${k} | ${v.passed} | ${v.total} | ${Math.round((v.passed / Math.max(1, v.total)) * 100)}% |`);
  }
  lines.push(`| **all** | **${s.passed}** | **${s.total}** | **${Math.round((s.passed / Math.max(1, s.total)) * 100)}%** |`);
  lines.push('');
  lines.push('| Case | Origin | Category | Result | Failed assertions |');
  lines.push('|---|---|---|---|---|');
  for (const r of results) {
    const failed = r.checks.filter((c) => !c.passed).map((c) => `${c.kind}: ${c.assertion}`).join('; ');
    lines.push(`| \`${r.id}\` | ${r.origin} | ${r.category} | ${r.passed ? 'pass' : 'FAIL'} | ${failed || '—'} |`);
  }
  return lines.join('\n') + '\n';
}

export function writeResults(label: string, payload: unknown, markdown: string): { json: string; md: string } {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const json = `${RESULTS_DIR}/${label}.json`;
  const md = `${RESULTS_DIR}/${label}.md`;
  writeFileSync(json, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  writeFileSync(md, markdown, 'utf8');
  return { json, md };
}

/** Simple flag reader: --label baseline --only order --concurrency 4 */
export function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  return v && !v.startsWith('--') ? v : fallback;
}
