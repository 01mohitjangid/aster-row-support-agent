import { describe, it, expect } from 'vitest';
import { loadCorpus } from '../../ingest/corpus.js';
import { detectCorpusConflicts, CONFLICT_RULES } from '../conflicts.js';

const chunks = loadCorpus();

describe('detectCorpusConflicts', () => {
  it('finds the Breeze Tumbler care contradiction between two active official documents', () => {
    const found = detectCorpusConflicts(chunks);
    const tumbler = found.find((c) => c.id === 'breeze-tumbler-dishwasher');
    expect(tumbler).toBeDefined();
    const files = tumbler!.sources.map((s) => s.split('#')[0]).sort();
    expect(files).toEqual(['11-product-care.md', '12-breeze-tumbler-product-card.md']);
  });

  it('quotes what each side actually says instead of picking a winner', () => {
    const tumbler = detectCorpusConflicts(chunks).find((c) => c.id === 'breeze-tumbler-dishwasher')!;
    expect(tumbler.summary).toMatch(/hand-?wash/i);
    expect(tumbler.summary).toMatch(/dishwasher safe/i);
    expect(tumbler.safest_interim).toMatch(/hand-?wash/i);
  });

  it('never raises a conflict from a superseded or unapproved document', () => {
    // The legacy 45-day policy and the 60-day migration scratchpad contradict the
    // current policy, but neither is authoritative, so neither is a real conflict.
    const found = detectCorpusConflicts(chunks);
    const allFiles = found.flatMap((c) => c.sources.map((s) => s.split('#')[0]));
    expect(allFiles).not.toContain('02-returns-policy-legacy.md');
    expect(allFiles).not.toContain('14-internal-content-migration-notes.md');
  });

  it('does not raise a conflict when only one pole is present in the corpus', () => {
    const onlyOneSide = chunks.filter((c) => c.file !== '12-breeze-tumbler-product-card.md');
    const found = detectCorpusConflicts(onlyOneSide);
    expect(found.find((c) => c.id === 'breeze-tumbler-dishwasher')).toBeUndefined();
  });

  it('requires the two poles to come from different files', () => {
    const oneFile = chunks.filter((c) => c.file === '11-product-care.md');
    expect(detectCorpusConflicts(oneFile)).toEqual([]);
  });

  it('gives every rule query triggers so a paraphrase still fires the check', () => {
    for (const rule of CONFLICT_RULES) {
      expect(rule.triggers.length).toBeGreaterThan(0);
    }
  });
});
