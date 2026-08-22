import { tokenize } from './bm25.js';

/**
 * Customer wording mapped onto the wording the policy documents actually use.
 *
 * Keyword search cannot bridge "it is cheaper now" to "price adjustment": the
 * two phrases share no words. Embeddings close that gap, but they need an API
 * key and a network call, and retrieval must stay useful without either. This
 * map is small, explicit, and additive — the customer's own words always stay
 * in the query and still carry the most weight.
 *
 * Keys are stemmed by the same tokenizer that indexes the corpus, so "refunded"
 * and "refunds" both hit the "refund" entry.
 */
export const SYNONYMS: Record<string, string[]> = {
  // money
  refund: ['reimbursement', 'money back'],
  money: ['refund'],
  paid: ['refund', 'charge'],
  reimburse: ['refund'],
  cheaper: ['price adjustment', 'price drop'],
  dropped: ['price adjustment'],
  difference: ['price adjustment'],
  discount: ['promotion', 'final sale'],
  charge: ['fee'],
  cost: ['fee', 'charge'],

  // question intent -> the vocabulary the policies use for a time limit
  long: ['window', 'timeframe'],
  soon: ['estimate', 'timeframe'],
  take: ['estimate', 'delivery'],
  deadline: ['window'],
  limit: ['window'],

  // returns
  exchange: ['return'],
  keep: ['return', 'condition'],
  unused: ['condition', 'resalable'],

  // damage
  broke: ['damaged', 'defective'],
  broken: ['damaged', 'defective'],
  crack: ['damaged', 'defective'],
  rip: ['damaged', 'defective'],
  tear: ['damaged', 'defective'],
  faulty: ['defective', 'warranty'],
  defective: ['warranty', 'damaged'],
  defect: ['warranty', 'damaged'],

  // shipping
  overseas: ['international', 'shipping'],
  abroad: ['international', 'shipping'],
  outside: ['international'],
  canada: ['international'],
  post: ['shipping'],
  deliver: ['shipping', 'delivery'],
  arrive: ['delivery', 'estimate'],
  late: ['delay', 'estimate'],
  delay: ['estimate', 'shipping'],
  track: ['tracking', 'carrier'],

  // orders
  cancel: ['cancellation', 'order changes'],
  stop: ['cancellation'],
  change: ['order changes', 'address'],

  // product care and warranty
  wash: ['care', 'cleaning'],
  clean: ['care'],
  dishwasher: ['care', 'cleaning'],
  guarantee: ['warranty'],
  cover: ['warranty'],
  lifetime: ['warranty'],

  // membership
  trailplus: ['membership'],
  member: ['membership'],
  subscription: ['membership'],

  // gift cards
  voucher: ['gift card'],
  giftcard: ['gift card'],
};

/**
 * Two-word customer phrases, keyed by their *stemmed* words.
 *
 * These cannot live in SYNONYMS. The tokenizer keeps internal hyphens, so a key
 * like "send-back" fires only for a customer who literally types the hyphen —
 * which almost nobody does. Matching here covers both spellings: `stemSequence`
 * splits on hyphens, so "send-back" and "send it back" reach the same entry.
 *
 * The two words are matched within a short window rather than strictly adjacent,
 * because customers write "send it back", "send something back", and "send the
 * item back", and a strict bigram catches only the first of those.
 */
export const PHRASES: Record<string, string[]> = {
  'send back': ['return'],
  'ship back': ['return'],
  'mail back': ['return'],
  'price drop': ['price adjustment'],
};

/**
 * How far apart the two halves of a phrase may sit.
 *
 * 3 is measured, not guessed. Two-modifier noun phrases are ordinary customer
 * wording — "send my damaged item back", "send the whole order back" — and they
 * sit at distance 3; narrowing to 2 dropped four of ten real phrasings.
 *
 * It does not trade that for precision. The one known false positive, "when will
 * you ship my package back to the warehouse", is at distance 2 and fires at
 * either width, so the narrower window gave up recall for nothing. It costs one
 * extra BM25 term on a shipping query and changes no ranking that matters; the
 * fix if it ever does is to make the `ship back` entry direction-aware, not to
 * shrink the window for all four entries.
 */
const PHRASE_WINDOW = 3;

/**
 * The ordered stem of each word in the query.
 *
 * `tokenize` interleaves the stem and the raw form of every word, which is right
 * for scoring and wrong for building bigrams, so the words are stemmed one at a
 * time here to keep the sequence aligned with what the customer wrote. Hyphens
 * are split so a hyphenated compound reaches the same phrase entry as the spaced
 * spelling.
 */
function stemSequence(query: string): string[] {
  return (query.toLowerCase().match(/[a-z0-9$][a-z0-9$.-]*/g) ?? [])
    .flatMap((w) => w.split('-'))
    .map((w) => tokenize(w)[0])
    .filter((w): w is string => Boolean(w));
}

/**
 * Append policy vocabulary for any customer term we recognise.
 *
 * Additive only: nothing is removed or rewritten, so an already-precise query
 * is never made worse, and an unrecognised query is returned untouched.
 */
export function expandQuery(query: string): string {
  const added = new Set<string>();
  for (const token of tokenize(query)) {
    for (const term of SYNONYMS[token] ?? []) added.add(term);
  }

  const seq = stemSequence(query);
  for (let i = 0; i < seq.length; i++) {
    for (let j = i + 1; j <= i + PHRASE_WINDOW && j < seq.length; j++) {
      for (const term of PHRASES[`${seq[i]} ${seq[j]}`] ?? []) added.add(term);
    }
  }

  if (added.size === 0) return query;
  return `${query} ${[...added].join(' ')}`;
}
