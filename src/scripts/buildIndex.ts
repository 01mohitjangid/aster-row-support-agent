import '../config/env.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadCorpus } from '../ingest/corpus.js';
import { embed } from '../retrieval/embeddings.js';
import { detectCorpusConflicts } from '../retrieval/conflicts.js';
import { CONFLICTS_PATH, INDEX_PATH, indexPayload } from '../retrieval/retriever.js';
import { runtimeConfig } from '../config/env.js';
import type { Chunk } from '../types.js';

/**
 * Build the on-disk retrieval index.
 *
 * Embeddings are optional. Without a key the index still works: retrieval falls
 * back to BM25 only, which is weaker on paraphrases but never wrong about which
 * documents are citable, because the authority gate is separate from scoring.
 */
const withoutEmbeddings = process.argv.includes('--no-embeddings');
const chunks: Chunk[] = loadCorpus();

async function main(): Promise<void> {
  let embedded = 0;
  if (!withoutEmbeddings && runtimeConfig().apiKey) {
    // One request for the whole corpus; 53 short chunks is well inside the limit.
    const vectors = await embed(chunks.map((c) => `${c.file} ${c.heading}\n${c.text}`));
    chunks.forEach((c, i) => {
      const v = vectors[i];
      if (v) {
        c.embedding = v;
        embedded += 1;
      }
    });
  }

  mkdirSync(dirname(INDEX_PATH), { recursive: true });
  writeFileSync(INDEX_PATH, JSON.stringify(indexPayload(chunks), null, 0), 'utf8');

  const conflicts = detectCorpusConflicts(chunks);
  writeFileSync(CONFLICTS_PATH, JSON.stringify(conflicts, null, 2) + '\n', 'utf8');

  const tiers = chunks.reduce<Record<string, number>>((acc, c) => {
    acc[c.tier] = (acc[c.tier] ?? 0) + 1;
    return acc;
  }, {});

  console.log(`Indexed ${chunks.length} chunks from ${new Set(chunks.map((c) => c.file)).size} documents`);
  console.log(`  citable (authoritative) : ${tiers['authoritative'] ?? 0}`);
  console.log(`  agent policy (internal) : ${tiers['agent-policy'] ?? 0}`);
  console.log(`  excluded by the gate    : ${tiers['excluded'] ?? 0}`);
  console.log(`  embeddings              : ${embedded > 0 ? `${embedded} vectors` : 'none (keyword-only retrieval)'}`);
  console.log(`  conflicts registered    : ${conflicts.length}`);
  console.log(`Wrote ${INDEX_PATH} and ${CONFLICTS_PATH}`);
}

main().catch((e: unknown) => {
  console.error(`Index build failed: ${(e as Error).message}`);
  process.exitCode = 1;
});
