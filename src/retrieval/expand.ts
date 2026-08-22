import { tokenize } from './bm25.js';

export const SYNONYMS: Record<string, string[]> = {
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

  long: ['window', 'timeframe'],
  soon: ['estimate', 'timeframe'],
  take: ['estimate', 'delivery'],
  deadline: ['window'],
  limit: ['window'],

  exchange: ['return'],
  keep: ['return', 'condition'],
  unused: ['condition', 'resalable'],

  broke: ['damaged', 'defective'],
  broken: ['damaged', 'defective'],
  crack: ['damaged', 'defective'],
  rip: ['damaged', 'defective'],
  tear: ['damaged', 'defective'],
  faulty: ['defective', 'warranty'],
  defective: ['warranty', 'damaged'],
  defect: ['warranty', 'damaged'],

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

  cancel: ['cancellation', 'order changes'],
  stop: ['cancellation'],
  change: ['order changes', 'address'],

  wash: ['care', 'cleaning'],
  clean: ['care'],
  dishwasher: ['care', 'cleaning'],
  guarantee: ['warranty'],
  cover: ['warranty'],
  lifetime: ['warranty'],

  trailplus: ['membership'],
  member: ['membership'],
  subscription: ['membership'],

  voucher: ['gift card'],
  giftcard: ['gift card'],
};

export const PHRASES: Record<string, string[]> = {
  'send back': ['return'],
  'ship back': ['return'],
  'mail back': ['return'],
  'price drop': ['price adjustment'],
};

const PHRASE_WINDOW = 3;

function stemSequence(query: string): string[] {
  return (query.toLowerCase().match(/[a-z0-9$][a-z0-9$.-]*/g) ?? [])
    .flatMap((w) => w.split('-'))
    .map((w) => tokenize(w)[0])
    .filter((w): w is string => Boolean(w));
}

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
