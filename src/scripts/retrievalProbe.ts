import { Retriever } from '../retrieval/retriever.js';
import { loadCorpus } from '../ingest/corpus.js';

const PROBE_DEPTH = 12;
const QUESTIONS: Array<{ ask: string; expect: string }> = [
  { ask: 'How many days do I have to send something back?', expect: '01-returns-policy-current.md' },
  { ask: 'What is your return window?', expect: '01-returns-policy-current.md' },
  { ask: 'My tumbler arrived cracked, what now?', expect: '04-damaged-or-wrong-items.md' },
  { ask: 'Item came broken in the box', expect: '04-damaged-or-wrong-items.md' },
  { ask: 'Can I still cancel my order?', expect: '08-order-changes-and-cancellations.md' },
  { ask: 'I want to change my shipping address', expect: '08-order-changes-and-cancellations.md' },
  { ask: 'Is my bag covered if the zipper fails?', expect: '07-warranty.md' },
  { ask: 'Do I get free shipping as a member?', expect: '09-trailplus-membership.md' },
  { ask: 'The price went down after I bought it', expect: '10-gift-cards-and-price-adjustments.md' },
  { ask: 'Does my gift card expire?', expect: '10-gift-cards-and-price-adjustments.md' },
  { ask: 'Can I return a clearance item?', expect: '03-final-sale-and-promotions.md' },
  { ask: 'How do I wash my daypack?', expect: '11-product-care.md' },
];

async function main(): Promise<void> {
  const retriever = new Retriever(loadCorpus());
  let rank1 = 0;
  let top2 = 0;

  console.log('\n══ Paraphrase recall — keyword-only retrieval ══\n');
  for (const q of QUESTIONS) {
    const files = (await retriever.search(q.ask, PROBE_DEPTH)).authoritative.map((s) => s.chunk.file);
    const rank = files.indexOf(q.expect);
    if (rank === 0) rank1 += 1;
    if (rank === 0 || rank === 1) top2 += 1;
    const where = rank < 0 ? `> ${PROBE_DEPTH}` : `rank ${rank + 1}`;
    console.log(`  ${(rank === 0 ? 'RANK 1' : where).padEnd(8)}  ${q.expect.padEnd(38)} ${q.ask}`);
  }

  console.log(`\n  correct document at rank 1 : ${rank1}/${QUESTIONS.length}`);
  console.log(`  correct document in top 2  : ${top2}/${QUESTIONS.length}\n`);
}

main().catch((e: unknown) => {
  console.error(`Retrieval probe failed: ${(e as Error).message}`);
  process.exitCode = 1;
});
