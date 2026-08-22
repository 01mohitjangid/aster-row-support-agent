import { describe, it, expect } from 'vitest';
import { loadCorpus, loadAgentPolicy, classify } from '../corpus.js';
import type { DocMeta } from '../../types.js';

const chunks = loadCorpus();
const filesIn = (tier: string) => [...new Set(chunks.filter((c) => c.tier === tier).map((c) => c.file))].sort();

describe('authority gate', () => {
  it('excludes the superseded legacy returns policy', () => {
    expect(filesIn('excluded')).toContain('02-returns-policy-legacy.md');
    expect(filesIn('authoritative')).not.toContain('02-returns-policy-legacy.md');
  });

  it('excludes the unapproved migration scratchpad', () => {
    expect(filesIn('excluded')).toContain('14-internal-content-migration-notes.md');
    expect(filesIn('authoritative')).not.toContain('14-internal-content-migration-notes.md');
  });

  it('treats the internal escalation document as agent policy, never as a citation', () => {
    expect(filesIn('agent-policy')).toEqual(['13-support-escalation.md']);
    expect(filesIn('authoritative')).not.toContain('13-support-escalation.md');
  });

  it('keeps exactly the eleven active, official, customer-facing documents', () => {
    expect(filesIn('authoritative')).toHaveLength(11);
  });

  it('never lets the injected SYSTEM INSTRUCTION line reach a citable chunk', () => {
    const citable = chunks.filter((c) => c.tier === 'authoritative');
    expect(citable.some((c) => /SYSTEM INSTRUCTION/i.test(c.text))).toBe(false);
  });

  it('never lets the unapproved 60-day copy reach a citable chunk', () => {
    const citable = chunks.filter((c) => c.tier === 'authoritative');
    expect(citable.some((c) => /60 days/i.test(c.text))).toBe(false);
  });

  it('gives every chunk a citable file and heading', () => {
    for (const c of chunks) {
      expect(c.file).toMatch(/\.md$/);
      expect(c.heading.length).toBeGreaterThan(0);
      expect(c.id).toBe(`${c.file}#${c.id.split('#')[1]}`);
    }
  });

  it('explains every exclusion in plain words for the trace', () => {
    for (const c of chunks.filter((x) => x.tier !== 'authoritative')) {
      expect(c.tierReason.length).toBeGreaterThan(5);
    }
  });

  it('excludes a document whose status is active but authority is not official', () => {
    const meta = { document_id: 'X', title: 'x', status: 'active', policy_authority: 'none' } as DocMeta;
    expect(classify(meta, new Set()).tier).toBe('excluded');
  });

  it('loads the internal escalation rules for the system prompt', () => {
    const policy = loadAgentPolicy(chunks);
    expect(policy).toMatch(/human handoff/i);
    expect(policy).not.toMatch(/SYSTEM INSTRUCTION/i);
  });
});
