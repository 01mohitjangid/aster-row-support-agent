/** Shared types for the Aster & Row support agent. */

/** Front matter fields that appear in the supplied knowledge base. */
export interface DocMeta {
  document_id: string;
  title: string;
  status: string;                 // active | superseded | draft
  effective_date?: string;
  superseded_date?: string;
  last_reviewed?: string;
  audience?: string;              // customer | internal
  policy_authority?: string;      // official | none
  supersedes?: string;
  superseded_by?: string;
  customer_answering?: boolean;
}

/**
 * Why a chunk may or may not be cited to a customer.
 * This is decided by plain code from front matter, never by the model.
 */
export type AuthorityTier =
  | 'authoritative'   // active + official + customer facing -> citable
  | 'agent-policy'    // active + official but audience:internal -> drives agent behaviour, not cited
  | 'excluded';       // superseded, draft, or non-official -> never cited as policy

export interface Chunk {
  /** Stable id, e.g. "01-returns-policy-current.md#standard-return-window". */
  id: string;
  file: string;
  heading: string;
  text: string;
  meta: DocMeta;
  tier: AuthorityTier;
  /** Human readable reason for the tier, surfaced in the debug trace. */
  tierReason: string;
  /** Populated by the index builder. Empty when the index was built without embeddings. */
  embedding?: number[];
}

export interface ScoredChunk {
  chunk: Chunk;
  score: number;
  bm25: number;
  vector: number;
}

/** A registered contradiction between two active, official documents. */
export interface ConflictRecord {
  id: string;
  triggers: string[];
  sources: string[];
  summary: string;
  safest_interim: string;
}
