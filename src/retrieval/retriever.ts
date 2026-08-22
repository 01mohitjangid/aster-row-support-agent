import { readFileSync, existsSync } from 'node:fs';
import type { Chunk, ScoredChunk, ConflictRecord } from '../types.js';
import { loadCorpus, corpusFingerprint } from '../ingest/corpus.js';
import { Bm25 } from './bm25.js';
import { embed, cosine } from './embeddings.js';
import { detectCorpusConflicts } from './conflicts.js';
import { tokenize } from './bm25.js';
import { expandQuery } from './expand.js';

export const INDEX_PATH = 'index/corpus-index.json';
export const CONFLICTS_PATH = 'index/conflicts.json';

/**
 * Reciprocal rank fusion constant.
 *
 * 60 is the constant from the RRF paper and it is a poor fit for a corpus this
 * small: with ~40 citable chunks the whole score range is 1/60 to 1/101, so one
 * rank of movement shifts a score by about 0.3%. It is kept because the ordering
 * it produces is correct and pinned by tests — but the ranking work is done by
 * the underlying ranks, not by tuning this number. See README section 9.
 */
const RRF_K = 60;

/**
 * How much the parent document's own relevance counts.
 *
 * A rare product noun in a short chunk can otherwise beat the document that is
 * genuinely about the question: "how long to return a backpack" matched the two
 * words "Bags and backpacks" in the care guide ahead of the returns policy.
 * Half a vote for the parent document breaks that tie without overriding a
 * strong chunk match.
 */
const DOC_WEIGHT = 0.5;

/**
 * Ablation switch, used to reproduce the pre-fix retrieval baseline.
 *
 * `RETRIEVAL_ABLATION=baseline` turns off query expansion and the
 * document-level signal, which is exactly the retriever the README's baseline
 * numbers were measured against. Without it the "before" score is a claim
 * nobody can re-run.
 */
function ablated(): boolean {
  return process.env.RETRIEVAL_ABLATION === 'baseline';
}

/** The on-disk shape written by `npm run index`. */
export interface CachedIndex {
  built_from?: string;
  chunks?: Chunk[];
}

/**
 * A cached index may only be used when it was built from the corpus on disk.
 *
 * The index bakes in each chunk's authority tier, so a stale one keeps serving
 * old policy text — and old tier decisions — with every test still green.
 */
export function indexIsFresh(
  cached: CachedIndex | null,
  fingerprint: string,
): cached is CachedIndex & { chunks: Chunk[] } {
  return Boolean(cached && cached.built_from === fingerprint && cached.chunks && cached.chunks.length > 0);
}

/**
 * The exact payload `npm run index` writes.
 *
 * Shared with the build script so the writer's key names cannot drift from the
 * reader's. If they did, every index would look stale forever, the warning would
 * fire on every run, and nothing would go red.
 */
export function indexPayload(chunks: Chunk[]): CachedIndex {
  return { built_from: corpusFingerprint(), chunks };
}

/**
 * Both sides of a registered conflict must be in the retrieved set by exact
 * chunk id.
 *
 * Matching at file level counted "some chunk of 11-product-care.md was
 * retrieved" as "the hand-wash claim was retrieved", so a question about
 * backpack care could raise the Breeze Tumbler dishwasher conflict.
 */
export function conflictSidesPresent(conflict: ConflictRecord, retrievedIds: Set<string>): boolean {
  return conflict.sources.filter((s) => retrievedIds.has(s)).length >= 2;
}

export interface RetrievalResult {
  /** Passages the agent may cite. */
  authoritative: ScoredChunk[];
  /**
   * Passages the agent may mention but must never cite as policy, such as the
   * superseded returns policy and the migration scratchpad. They are included
   * so the agent can explain *why* they do not apply instead of ignoring them.
   */
  nonAuthoritative: ScoredChunk[];
  conflicts: ConflictRecord[];
  usedEmbeddings: boolean;
}

export class Retriever {
  private chunks: Chunk[];
  private conflicts: ConflictRecord[];
  private hasEmbeddings: boolean;

  /**
   * `conflicts` is injectable so a test can name a non-citable source and prove
   * the authority gate still holds. Every registered conflict in the real corpus
   * has two authoritative sides, so nothing in the shipped registry can exercise
   * that path.
   *
   * An EMPTY array falls back to the real registry rather than being honoured.
   * `??` would have accepted `[]` as a deliberate choice and turned conflict
   * detection off silently — the exact failure the fallback below exists to
   * prevent, reintroduced through the door that was added to test it.
   */
  constructor(chunks?: Chunk[], conflicts?: ConflictRecord[]) {
    this.chunks = chunks ?? Retriever.loadChunks();
    this.hasEmbeddings = this.chunks.some((c) => c.embedding && c.embedding.length > 0);
    // Below: prefer the built registry, but never depend on a build step having
    // run — falling through to detectCorpusConflicts means an absent registry
    // file cannot silently turn the conflict check off either.
    this.conflicts = conflicts?.length
      ? conflicts
      : existsSync(CONFLICTS_PATH)
        ? (JSON.parse(readFileSync(CONFLICTS_PATH, 'utf8')) as ConflictRecord[])
        : detectCorpusConflicts(this.chunks);
  }

  /** Prefer the cached index with embeddings; fall back to a fresh parse. */
  static loadChunks(): Chunk[] {
    if (existsSync(INDEX_PATH)) {
      const cached = JSON.parse(readFileSync(INDEX_PATH, 'utf8')) as CachedIndex;
      if (indexIsFresh(cached, corpusFingerprint())) return cached.chunks;
      console.warn(
        `[retrieval] ${INDEX_PATH} was built from a different knowledge-base and is being ignored. ` +
          'Re-parsing from source; run `npm run index` to rebuild it.',
      );
    }
    return loadCorpus();
  }

  private fuse(query: string, queryVector: number[] | null, pool: Chunk[]): ScoredChunk[] {
    const bm = new Bm25(pool);
    const bmScores = bm.score(query);

    // One synthetic document per file, so "which document is this about?" is
    // scored separately from "which paragraph matched?".
    const files = [...new Set(pool.map((c) => c.file))];
    const documents = ablated() ? [] : files.map((f) => {
      const own = pool.filter((c) => c.file === f);
      return {
        heading: own[0]?.meta.title ?? f,
        text: own.map((c) => `${c.heading}\n${c.text}`).join('\n'),
      };
    });
    const docScores = documents.length ? new Bm25(documents).score(query) : [];

    const vecScores = pool.map((c) =>
      queryVector && c.embedding?.length ? cosine(queryVector, c.embedding) : 0,
    );

    const rankOf = (scores: number[]): number[] => {
      const order = scores.map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s);
      const rank = new Array<number>(scores.length).fill(scores.length);
      order.forEach((o, r) => {
        rank[o.i] = r;
      });
      return rank;
    };

    const bmRank = rankOf(bmScores);
    const vecRank = rankOf(vecScores);
    const docRank = rankOf(docScores);
    const docSignal = new Map(files.map((f, i) => [f, { score: docScores[i] ?? 0, rank: docRank[i] ?? files.length }]));

    return pool
      .map((chunk, i) => {
        const bmPart = (bmScores[i] as number) > 0 ? 1 / (RRF_K + (bmRank[i] as number)) : 0;
        const vecPart = queryVector && (vecScores[i] as number) > 0 ? 1 / (RRF_K + (vecRank[i] as number)) : 0;
        const doc = docSignal.get(chunk.file);
        const docPart = doc && doc.score > 0 ? DOC_WEIGHT / (RRF_K + doc.rank) : 0;
        return {
          chunk,
          score: bmPart + vecPart + docPart,
          bm25: Number((bmScores[i] as number).toFixed(4)),
          vector: Number((vecScores[i] as number).toFixed(4)),
        };
      })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  /**
   * Detect a registered contradiction between two active official documents.
   *
   * A conflict fires when the question is about the conflicted topic *and* the
   * retrieved set actually contains both sides. This triggers on meaning rather
   * than on exact wording, so paraphrases still fire.
   */
  private detectConflicts(query: string, retrieved: ScoredChunk[]): ConflictRecord[] {
    const qTokens = new Set(tokenize(query));
    const ids = new Set(retrieved.map((r) => r.chunk.id));

    return this.conflicts.filter((c) => {
      const topicHit = c.triggers.some((t) => tokenize(t).every((tok) => qTokens.has(tok)));
      return topicHit && conflictSidesPresent(c, ids);
    });
  }

  async search(query: string, topK = 6): Promise<RetrievalResult> {
    let queryVector: number[] | null = null;
    if (this.hasEmbeddings) {
      try {
        queryVector = (await embed([query]))[0] ?? null;
      } catch {
        queryVector = null; // Keyword-only retrieval still works without the API.
      }
    }

    const citable = this.chunks.filter((c) => c.tier === 'authoritative');
    const excluded = this.chunks.filter((c) => c.tier === 'excluded');

    // Only the keyword half is expanded. The embedding already understands the
    // customer's own phrasing, and padding it with policy jargon blurs it.
    const lexical = ablated() ? query : expandQuery(query);
    const ranked = this.fuse(lexical, queryVector, citable);
    const authoritative = ranked.slice(0, topK);
    const nonAuthoritative = this.fuse(lexical, queryVector, excluded).slice(0, 2);

    // Conflicts are detected over the whole ranked list, then any side that did
    // not make the top-K is promoted into the context. The agent is required to
    // quote and cite both positions, so raising a conflict while withholding one
    // of them would ask for an answer it has no source for.
    const conflicts = this.detectConflicts(query, ranked);
    const cited = new Set(authoritative.map((s) => s.chunk.id));
    for (const id of new Set(conflicts.flatMap((c) => c.sources))) {
      if (cited.has(id)) continue;
      const side = ranked.find((s) => s.chunk.id === id);
      if (side) {
        authoritative.push(side);
        cited.add(id);
      }
    }

    return {
      authoritative,
      nonAuthoritative,
      conflicts,
      usedEmbeddings: queryVector !== null,
    };
  }

  get allChunks(): Chunk[] {
    return this.chunks;
  }
}
