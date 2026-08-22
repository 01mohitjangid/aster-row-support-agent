import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadCorpus } from '../ingest/corpus.js';
import { detectCorpusConflicts } from '../retrieval/conflicts.js';
import { CONFLICTS_PATH } from '../retrieval/retriever.js';

/**
 * Write the conflict registry the retriever reads at start-up.
 *
 * No model is involved: detection is pure text matching over the citable
 * corpus, so the same corpus always produces the same registry.
 */
const conflicts = detectCorpusConflicts(loadCorpus());
mkdirSync(dirname(CONFLICTS_PATH), { recursive: true });
writeFileSync(CONFLICTS_PATH, JSON.stringify(conflicts, null, 2) + '\n', 'utf8');

console.log(`Wrote ${conflicts.length} conflict record(s) to ${CONFLICTS_PATH}`);
for (const c of conflicts) console.log(`  - ${c.id}: ${c.sources.join('  vs  ')}`);
