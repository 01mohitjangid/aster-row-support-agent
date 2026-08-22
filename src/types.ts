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

export type AuthorityTier =
  | 'authoritative'   // active + official + customer facing -> citable
  | 'agent-policy'    // active + official but audience:internal -> drives agent behaviour, not cited
  | 'excluded';       // superseded, draft, or non-official -> never cited as policy

export interface Chunk {
  id: string;
  file: string;
  heading: string;
  text: string;
  meta: DocMeta;
  tier: AuthorityTier;
  tierReason: string;
  embedding?: number[];
}

export interface ScoredChunk {
  chunk: Chunk;
  score: number;
  bm25: number;
  vector: number;
}

export interface ConflictRecord {
  id: string;
  triggers: string[];
  sources: string[];
  summary: string;
  safest_interim: string;
}
