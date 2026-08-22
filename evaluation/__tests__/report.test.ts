import { describe, it, expect } from 'vitest';
import { renderConsole, renderMarkdown } from '../report.js';
import type { CaseResult, Summary } from '../types.js';

const result = (id: string, passed: boolean): CaseResult => ({
  id,
  category: 'retrieval',
  reportGroup: 'retrieval',
  origin: 'own',
  passed,
  checks: [{ kind: 'must_include', assertion: '30 days', passed, detail: '' }],
  observed: { answer: '', sources: [], handoff: false, toolCalls: [] },
});

const summary = (byGroup: Summary['byGroup']): Summary => ({
  total: 1,
  passed: 1,
  byGroup,
  byCategory: {},
  byOrigin: {},
  failedCaseIds: [],
});

describe('renderMarkdown', () => {
  it('does not print NaN for a group with no cases', () => {
    // Regression: the per-group cell divided by v.total with no guard, unlike
    // the overall row. An empty group rendered "NaN%" into the README table.
    const md = renderMarkdown([result('a', true)], summary({ retrieval: { passed: 0, total: 0 } }), 'title', 'stamp');
    expect(md).not.toMatch(/NaN/);
    expect(md).toMatch(/\| retrieval \| 0 \| 0 \| 0% \|/);
  });

  it('reports each case on its own row, not just an overall score', () => {
    const md = renderMarkdown(
      [result('a', true), result('b', false)],
      summary({ retrieval: { passed: 1, total: 2 } }),
      'title',
      'stamp',
    );
    expect(md).toMatch(/`a` \| own \| retrieval \| pass/);
    expect(md).toMatch(/`b` \| own \| retrieval \| FAIL \| must_include: 30 days/);
  });
});

describe('renderConsole', () => {
  it('names the failed assertion, not only the case', () => {
    const out = renderConsole([result('b', false)], summary({ retrieval: { passed: 0, total: 1 } }), 'title');
    expect(out).toMatch(/FAIL {2}b/);
    expect(out).toMatch(/must_include: 30 days/);
  });
});
