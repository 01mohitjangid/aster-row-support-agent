import { describe, it, expect } from 'vitest';
import { expandQuery, SYNONYMS } from '../expand.js';
import { Retriever } from '../retriever.js';
import { loadCorpus } from '../../ingest/corpus.js';

describe('expandQuery', () => {
  it('keeps the original words', () => {
    expect(expandQuery('is it cheaper now')).toContain('cheaper now');
  });

  it('bridges customer wording to policy wording', () => {
    expect(expandQuery('it is cheaper now, can I get the difference back')).toMatch(/price adjustment/i);
    expect(expandQuery('I want my money back')).toMatch(/refund/i);
    expect(expandQuery('do you ship overseas')).toMatch(/international/i);
    expect(expandQuery('the zipper broke')).toMatch(/damaged|defective/i);
  });

  it('adds nothing for a query with no known trigger', () => {
    expect(expandQuery('hello there')).toBe('hello there');
  });

  it('never expands the same term twice', () => {
    const out = expandQuery('refund refund refund');
    const hits = out.split(/\s+/).filter((w) => w === 'reimbursement').length;
    expect(hits).toBeLessThanOrEqual(1);
  });

  it('maps every synonym entry to at least one policy term', () => {
    for (const [trigger, terms] of Object.entries(SYNONYMS)) {
      expect(terms.length, trigger).toBeGreaterThan(0);
    }
  });
});

describe('Retriever recall with expansion', () => {
  const retriever = new Retriever(loadCorpus());
  const filesFor = async (q: string) => (await retriever.search(q)).authoritative.map((s) => s.chunk.file);

  it('finds the price adjustment policy from plain customer wording', async () => {
    expect(await filesFor('I bought a daypack three days ago and it is cheaper now. Can you refund me the difference?')).toContain(
      '10-gift-cards-and-price-adjustments.md',
    );
  });

  it('finds the damaged-items policy when the customer says the zipper broke', async () => {
    expect(await filesFor('my new bag arrived with a broken zipper')).toContain('04-damaged-or-wrong-items.md');
  });

  it('finds the international shipping policy from the word overseas', async () => {
    expect(await filesFor('do you post anything overseas?')).toContain('06-international-shipping.md');
  });

  it('still never returns a superseded or unapproved document as citable', async () => {
    const files = await filesFor('how many days do I have to return something, I heard it was 45 or 60');
    expect(files).not.toContain('02-returns-policy-legacy.md');
    expect(files).not.toContain('14-internal-content-migration-notes.md');
  });
});

describe('expandQuery — multi-word customer phrases', () => {
  it('bridges "send back" to the returns vocabulary', () => {
    // Regression: the map keyed this as "send-back", which the tokenizer only
    // ever produces when the customer literally types the hyphen.
    expect(expandQuery('I want to send it back')).toMatch(/return/i);
    expect(expandQuery('how many days do I have to send something back')).toMatch(/return/i);
  });

  it('bridges "price drop" to the price adjustment policy', () => {
    expect(expandQuery('there was a price drop after I ordered')).toMatch(/price adjustment/i);
  });

  it('spans a two-modifier noun phrase', () => {
    // Pins PHRASE_WINDOW. These sit at distance 3, which is ordinary customer
    // wording; at a window of 2 all three stop matching and nothing else in the
    // suite goes red, which is how the constant drifted the wrong way once.
    expect(expandQuery('how do I send my damaged item back')).toMatch(/return/i);
    expect(expandQuery('send the whole order back')).toMatch(/return/i);
    expect(expandQuery('I need to send my broken tumbler back')).toMatch(/return/i);
  });

  it('reaches the same entry from the hyphenated spelling', () => {
    // tokenize() keeps internal hyphens, so "send-back" is a single token and
    // would miss the two-word entry unless the sequence splits on the hyphen.
    expect(expandQuery('what is the send-back window')).toMatch(/return/i);
    expect(expandQuery('was there a price-drop last week')).toMatch(/price adjustment/i);
  });

  it('still adds nothing when only one half of a phrase is present', () => {
    expect(expandQuery('send me a receipt')).not.toMatch(/\breturn\b/i);
  });
});
