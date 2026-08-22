const STOP = new Set(
  ('a an the and or but if of to in on at for with is are was were be been do does did i my me you your it its this ' +
   'that these those as by from can could will would should may might have has had not no so than then there here ' +
   'what when where which who whom how why all any some very just about into over under they them their our we us')
    .split(' '),
);

function stem(w: string): string {
  let s = w.replace(/(ies)$/, 'y').replace(/(sses|shes|ches|xes)$/, (m) => m.slice(0, -2));

  const stripped = s.replace(/(ing|ed)$/, '');
  if (stripped !== s) {
    s = /([^aeiou])\1$/.test(stripped) && !/(ll|ss|zz)$/.test(stripped) ? stripped.slice(0, -1) : stripped;
  }

  const deAdverb = s.replace(/ly$/, '');
  if (deAdverb !== s && deAdverb.length >= 5 && /[^aeiou]$/.test(deAdverb)) s = deAdverb;

  return s.replace(/s$/, '');
}

export function tokenize(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9$][a-z0-9$.-]*/g) ?? [];
  const out: string[] = [];
  for (const w of words) {
    const clean = w.replace(/^[.-]+|[.-]+$/g, '');
    if (!clean || STOP.has(clean)) continue;
    out.push(stem(clean));
    if (stem(clean) !== clean) out.push(clean);
  }
  return out;
}

const K1 = 1.5;
const B = 0.75;

export interface Scorable {
  heading: string;
  text: string;
}

export class Bm25 {
  private docs: string[][] = [];
  private df = new Map<string, number>();
  private avgLen = 0;

  constructor(private chunks: Scorable[]) {
    this.docs = chunks.map((c) => tokenize(`${c.heading} ${c.heading} ${c.text}`));
    for (const d of this.docs) {
      for (const t of new Set(d)) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    }
    this.avgLen = this.docs.reduce((a, d) => a + d.length, 0) / Math.max(1, this.docs.length);
  }

  score(query: string): number[] {
    const q = tokenize(query);
    const N = this.docs.length;
    return this.docs.map((doc) => {
      const len = doc.length;
      const tf = new Map<string, number>();
      for (const t of doc) tf.set(t, (tf.get(t) ?? 0) + 1);
      let s = 0;
      for (const term of new Set(q)) {
        const f = tf.get(term);
        if (!f) continue;
        const df = this.df.get(term) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * len) / this.avgLen)));
      }
      return s;
    });
  }

  get size(): number {
    return this.chunks.length;
  }
}
