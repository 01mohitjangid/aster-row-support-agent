import type { Chunk, ConflictRecord } from '../types.js';

/**
 * One side of a known contradiction.
 *
 * `patterns` are matched against the chunk text. `quote` is the short phrase
 * shown to the customer so the agent can report both positions verbatim instead
 * of paraphrasing one of them away.
 */
export interface ConflictPole {
  label: string;
  quote: string;
  patterns: RegExp[];
}

export interface ConflictRule {
  id: string;
  topic: string;
  /** The claim only counts when the chunk is actually about this subject. */
  subject: RegExp;
  /** Query phrases that should make the retriever re-check this conflict. */
  triggers: string[];
  poles: [ConflictPole, ConflictPole];
  safest_interim: string;
}

/**
 * Contradictions worth detecting between *active, official* documents.
 *
 * Superseded and unapproved documents are not conflicts — the authority gate
 * already removes them, and a removed document has no standing to disagree with
 * anything. Only a genuine disagreement between two live policies belongs here.
 */
export const CONFLICT_RULES: ConflictRule[] = [
  {
    id: 'breeze-tumbler-dishwasher',
    topic: 'how the Breeze Tumbler may be cleaned',
    subject: /breeze\s+tumbler/i,
    triggers: ['dishwasher', 'tumbler wash', 'tumbler clean', 'tumbler care', 'breeze tumbler'],
    poles: [
      {
        label: 'hand-wash the body',
        quote: 'the stainless-steel body should be hand-washed and only the lid is dishwasher safe',
        patterns: [/hand[-\s]?wash/i],
      },
      {
        label: 'everything is dishwasher safe',
        quote: 'all components are dishwasher safe on the top rack',
        patterns: [/all\s+components?\s+(?:are\s+)?dishwasher[-\s]safe/i],
      },
    ],
    safest_interim:
      'Until a specialist confirms, hand-wash the stainless-steel body and put only the lid on the top rack. That is safe under either document.',
  },
];

/** A chunk is "about" a subject if its document title, heading, or body says so. */
function subjectMatches(rule: ConflictRule, c: Chunk): boolean {
  return rule.subject.test(`${c.meta.title ?? ''} ${c.heading} ${c.text}`);
}

function poleMatches(pole: ConflictPole, c: Chunk): boolean {
  return pole.patterns.some((p) => p.test(c.text));
}

/**
 * Find contradictions that two citable documents genuinely assert.
 *
 * This is ordinary code on purpose. The agent is told to surface conflicts, but
 * an instruction is not a detector: if neither side is flagged before the model
 * runs, the model quietly picks whichever passage it saw first.
 */
export function detectCorpusConflicts(chunks: Chunk[]): ConflictRecord[] {
  const citable = chunks.filter((c) => c.tier === 'authoritative');
  const out: ConflictRecord[] = [];

  for (const rule of CONFLICT_RULES) {
    const onTopic = citable.filter((c) => subjectMatches(rule, c));
    const [poleA, poleB] = rule.poles;
    const sideA = onTopic.filter((c) => poleMatches(poleA, c));
    const sideB = onTopic.filter((c) => poleMatches(poleB, c));

    // The same document restating itself is not a conflict.
    let pair: [Chunk, Chunk] | null = null;
    for (const a of sideA) {
      const b = sideB.find((x) => x.file !== a.file);
      if (b) {
        pair = [a, b];
        break;
      }
    }
    if (!pair) continue;

    const [a, b] = pair;
    out.push({
      id: rule.id,
      triggers: rule.triggers,
      sources: [a.id, b.id].sort(),
      summary:
        `Two current official documents disagree about ${rule.topic}. ` +
        `${a.file} (${a.heading}) says ${poleA.quote}. ` +
        `${b.file} (${b.heading}) says ${poleB.quote}.`,
      safest_interim: rule.safest_interim,
    });
  }

  return out;
}
