import { describe, it, expect } from 'vitest';
import { Bm25, tokenize } from '../bm25.js';
import { loadCorpus } from '../../ingest/corpus.js';

describe('tokenize', () => {
  it('drops stop words', () => {
    expect(tokenize('what is the return window')).not.toContain('the');
  });

  it('collides return / returns / returned onto one stem', () => {
    expect(tokenize('returns')).toContain('return');
    expect(tokenize('returned')).toContain('return');
  });

  it('keeps the literal form of numbers and prices so exact matches still work', () => {
    expect(tokenize('the fee is $6.95')).toContain('$6.95');
    expect(tokenize('45 calendar days')).toContain('45');
  });
});

describe('Bm25 over the real corpus', () => {
  const chunks = loadCorpus().filter((c) => c.tier === 'authoritative');
  const bm = new Bm25(chunks);
  const best = (q: string) => {
    const scores = bm.score(q);
    let bi = 0;
    scores.forEach((s, i) => {
      if (s > (scores[bi] ?? 0)) bi = i;
    });
    return chunks[bi]!;
  };

  it('ranks the current returns policy first when the question uses policy wording', () => {
    expect(best('What is the standard return window after delivery?').file).toBe('01-returns-policy-current.md');
  });

  it('documents the known weakness that fusion exists to correct', () => {
    // "backpack" is rare, so BM25 alone lets a two-word care-guide heading beat
    // the returns policy. Retriever.search corrects this; see retriever.test.ts.
    expect(best('How long do I have to return a backpack?').file).toBe('11-product-care.md');
  });

  it('ranks the international shipping document first for a Canada question', () => {
    expect(best('Do you ship to Canada and how long does it take?').file).toBe('06-international-shipping.md');
  });

  it('ranks the warranty document first for a lifetime warranty question', () => {
    expect(best('Do all products have a lifetime warranty?').file).toBe('07-warranty.md');
  });

  it('scores nothing for a query with no overlap at all', () => {
    expect(bm.score('zzzqqq nonexistentterm').every((s) => s === 0)).toBe(true);
  });
});

describe('tokenize — consonant doubling and adverbs', () => {
  const shares = (a: string, b: string) => tokenize(a).some((t) => tokenize(b).includes(t));

  it('collides ship / shipping / shipped onto one stem', () => {
    // Regression: "shipping" stemmed to "shipp" while "ship" stayed "ship", so a
    // customer asking "do you ship..." shared no token with the shipping policy.
    expect(tokenize('shipping')).toContain('ship');
    expect(tokenize('shipped')).toContain('ship');
    expect(shares('ship', 'shipping')).toBe(true);
  });

  it('collides an -ly adverb onto its adjective', () => {
    expect(tokenize('internationally')).toContain('international');
    expect(shares('internationally', 'international')).toBe(true);
  });

  it('does not over-strip a genuine double l, s, or z', () => {
    // Porter step 1b exempts these: "called" must stay "call", not become "cal".
    expect(tokenize('called')).toContain('call');
    expect(tokenize('call')).toContain('call');
    expect(shares('pass', 'passes')).toBe(true);
  });

  it('does not strip -ly when the remainder is not a word', () => {
    expect(tokenize('family')).toContain('family');
    expect(tokenize('family')).not.toContain('fami');
  });

  it('leaves a short -ly remainder alone', () => {
    // Pins the length bound itself: at >= 4 these become "supp" and "comp".
    // The bound is a tuning constant, and nothing else in the suite notices it.
    expect(tokenize('supply')).toContain('supply');
    expect(tokenize('supply')).not.toContain('supp');
    expect(tokenize('comply')).not.toContain('comp');
  });
});
