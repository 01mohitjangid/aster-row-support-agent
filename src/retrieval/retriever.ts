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

const RRF_K = 60;

const DOC_WEIGHT = 0.5;

function ablated(): boolean {
  return process.env.RETRIEVAL_ABLATION === 'baseline';
}

export interface CachedIndex {
  built_from?: string;
  chunks?: Chunk[];
}

export function indexIsFresh(
  cached: CachedIndex | null,
  fingerprint: string,
): cached is CachedIndex & { chunks: Chunk[] } {
  return Boolean(cached && cached.built_from === fingerprint && cached.chunks && cached.chunks.length > 0);
}

export function indexPayload(chunks: Chunk[]): CachedIndex {
  return { built_from: corpusFingerprint(), chunks };
}

export function conflictSidesPresent(conflict: ConflictRecord, retrievedIds: Set<string>): boolean {
  return conflict.sources.filter((s) => retrievedIds.has(s)).length >= 2;
}

export interface RetrievalResult {
  authoritative: ScoredChunk[];
  nonAuthoritative: ScoredChunk[];
  conflicts: ConflictRecord[];
  usedEmbeddings: boolean;
}

export class Retriever {
  private chunks: Chunk[];
  private conflicts: ConflictRecord[];
  private hasEmbeddings: boolean;

  constructor(chunks?: Chunk[], conflicts?: ConflictRecord[]) {
    this.chunks = chunks ?? Retriever.loadChunks();
    this.hasEmbeddings = this.chunks.some((c) => c.embedding && c.embedding.length > 0);
    this.conflicts = conflicts?.length
      ? conflicts
      : existsSync(CONFLICTS_PATH)
        ? (JSON.parse(readFileSync(CONFLICTS_PATH, 'utf8')) as ConflictRecord[])
        : detectCorpusConflicts(this.chunks);
  }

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

    const lexical = ablated() ? query : expandQuery(query);
    const ranked = this.fuse(lexical, queryVector, citable);
    const authoritative = ranked.slice(0, topK);
    const nonAuthoritative = this.fuse(lexical, queryVector, excluded).slice(0, 2);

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
