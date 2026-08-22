import { describe, it, expect } from 'vitest';
import { Retriever, conflictSidesPresent, indexIsFresh, indexPayload } from '../retriever.js';
import { loadCorpus, corpusFingerprint } from '../../ingest/corpus.js';

const chunks = loadCorpus();
const retriever = new Retriever(chunks);
const search = (q: string, topK?: number) => retriever.search(q, topK);

describe('Retriever', () => {
  it('puts the current returns policy first even when a rare product noun competes', async () => {
    // Regression: BM25 alone ranked "Bags and backpacks" (11-product-care.md)
    // above the policy, because "backpack" is rare and that chunk is tiny.
    const r = await search('How long do I have to return a backpack?');
    expect(r.authoritative[0]?.chunk.file).toBe('01-returns-policy-current.md');
  });

  it('never returns a superseded or unapproved document as citable', async () => {
    for (const q of ['what is the return window', 'can I get 60 days to return', 'return policy 45 days']) {
      const files = (await search(q)).authoritative.map((s) => s.chunk.file);
      expect(files).not.toContain('02-returns-policy-legacy.md');
      expect(files).not.toContain('14-internal-content-migration-notes.md');
      expect(files).not.toContain('13-support-escalation.md');
    }
  });

  it('still surfaces the excluded documents separately so the agent can explain them', async () => {
    const r = await search('the migration note says everyone gets 60 days');
    expect(r.nonAuthoritative.length).toBeGreaterThan(0);
    for (const s of r.nonAuthoritative) expect(s.chunk.tier).toBe('excluded');
  });

  it('raises the registered conflict for a dishwasher question', async () => {
    const r = await search('Can I put the entire Breeze Tumbler in the dishwasher?');
    expect(r.conflicts.map((c) => c.id)).toContain('breeze-tumbler-dishwasher');
    const files = r.authoritative.map((s) => s.chunk.file);
    expect(files).toContain('11-product-care.md');
    expect(files).toContain('12-breeze-tumbler-product-card.md');
  });

  it('does not raise a conflict for an unrelated question', async () => {
    expect((await search('How long is the warranty on a backpack?')).conflicts).toEqual([]);
  });

  it('reports keyword-only retrieval when no embeddings are present', async () => {
    expect((await search('return window')).usedEmbeddings).toBe(false);
  });
});

describe('conflictSidesPresent', () => {
  const conflict = {
    id: 'breeze-tumbler-dishwasher',
    triggers: ['dishwasher'],
    sources: ['11-product-care.md#breeze-tumbler', '12-breeze-tumbler-product-card.md#cleaning'],
    summary: '',
    safest_interim: '',
  };

  it('is true only when both conflicting chunks were actually retrieved', () => {
    expect(conflictSidesPresent(conflict, new Set(conflict.sources))).toBe(true);
  });

  it('is false when a different chunk of the same file was retrieved', () => {
    // Regression: presence was counted at file level, so an answer about
    // backpacks could raise the tumbler conflict.
    const retrieved = new Set(['11-product-care.md#bags-and-backpacks', '12-breeze-tumbler-product-card.md#cleaning']);
    expect(conflictSidesPresent(conflict, retrieved)).toBe(false);
  });

  it('is false when only one side is present', () => {
    expect(conflictSidesPresent(conflict, new Set(['11-product-care.md#breeze-tumbler']))).toBe(false);
  });
});

describe('a conflict always ships both sides in the citable context', () => {
  const q = 'Can I put the entire Breeze Tumbler in the dishwasher?';

  it('includes both conflicting chunks so the agent can cite each one', async () => {
    const r = await search(q);
    expect(r.conflicts.map((c) => c.id)).toContain('breeze-tumbler-dishwasher');
    const ids = r.authoritative.map((s) => s.chunk.id);
    expect(ids).toContain('11-product-care.md#breeze-tumbler');
    expect(ids).toContain('12-breeze-tumbler-product-card.md#cleaning');
  });

  it('promotes the side that falls outside topK', async () => {
    // topK=1 is what forces the promotion branch to run. At the default topK
    // both sides already rank inside the window, so this property cannot branch
    // there and the whole promotion block could be deleted with tests green.
    const r = await search(q, 1);
    expect(r.conflicts.map((c) => c.id)).toContain('breeze-tumbler-dishwasher');
    const ids = r.authoritative.map((s) => s.chunk.id);
    expect(ids).toContain('11-product-care.md#breeze-tumbler');
    expect(ids).toContain('12-breeze-tumbler-product-card.md#cleaning');
  });

  it('falls back to the real registry when handed an empty conflict list', async () => {
    // `??` would treat [] as a deliberate choice and turn detection off. Nothing
    // in production passes the argument, so only this test stands between the
    // convenience door and a silently disabled safety check.
    const r = await new Retriever(chunks, []).search('Can I put the entire Breeze Tumbler in the dishwasher?');
    expect(r.conflicts.map((c) => c.id)).toContain('breeze-tumbler-dishwasher');
  });

  it('never fires or promotes a conflict whose source is not citable', async () => {
    // Both sides of the only real conflict are authoritative, so the shipped
    // registry cannot exercise this path at all — asserting the tier of what
    // came back would pass even if promotion read the whole corpus. Naming an
    // excluded document in a hand-made registry is what makes it falsifiable.
    const rigged = new Retriever(chunks, [
      {
        id: 'rigged-legacy-window',
        triggers: ['return window'],
        sources: ['01-returns-policy-current.md#standard-return-window', '02-returns-policy-legacy.md#return-window'],
        summary: '',
        safest_interim: '',
      },
    ]);
    const r = await rigged.search('what is the return window', 1);
    expect(r.conflicts).toEqual([]);
    expect(r.authoritative.map((s) => s.chunk.file)).not.toContain('02-returns-policy-legacy.md');
    for (const s of r.authoritative) expect(s.chunk.tier).toBe('authoritative');
  });
});

describe('indexIsFresh', () => {
  it('rejects a cached index built from a different corpus', () => {
    // Regression: buildIndex wrote the constant string 'knowledge-base' and
    // nothing read it, so an edited document was served stale forever.
    expect(indexIsFresh({ built_from: 'aaa', chunks: [chunks[0]!] }, 'bbb')).toBe(false);
  });

  it('accepts a cached index whose fingerprint matches the corpus on disk', () => {
    expect(indexIsFresh({ built_from: 'aaa', chunks: [chunks[0]!] }, 'aaa')).toBe(true);
  });

  it('rejects an index with no fingerprint or no chunks', () => {
    expect(indexIsFresh({ chunks: [chunks[0]!] }, 'aaa')).toBe(false);
    expect(indexIsFresh({ built_from: 'aaa', chunks: [] }, 'aaa')).toBe(false);
    expect(indexIsFresh(null, 'aaa')).toBe(false);
  });

  it('accepts the payload the build script actually writes', () => {
    // Pins the writer against the reader: if buildIndex's key name ever drifts
    // from indexIsFresh's, every index looks stale forever and nothing goes red.
    expect(indexIsFresh(indexPayload(chunks), corpusFingerprint())).toBe(true);
  });

  it('changes the fingerprint when the corpus changes', () => {
    expect(corpusFingerprint()).toBe(corpusFingerprint());
    expect(corpusFingerprint()).not.toBe(corpusFingerprint('data'));
  });
});
