import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import matter from 'gray-matter';
import type { Chunk, DocMeta, AuthorityTier } from '../types.js';

export const KB_DIR = 'knowledge-base';

/**
 * A content hash of every markdown file in the corpus.
 *
 * Stored in the built index so a cached index can be recognised as stale. The
 * index used to record the constant string 'knowledge-base', which nothing read,
 * so an edited document was served from the old index forever.
 */
export function corpusFingerprint(kbDir: string = KB_DIR): string {
  const h = createHash('sha256');
  for (const file of readdirSync(kbDir).filter((f) => f.endsWith('.md')).sort()) {
    h.update(file);
    h.update(readFileSync(join(kbDir, file)));
  }
  return h.digest('hex').slice(0, 16);
}

/** Turn a heading into a stable url-safe fragment. */
function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Split one markdown document into chunks at every `##` heading.
 *
 * The supplied documents are short and their headings are meaningful
 * ("Standard return window", "Canada delivery estimate"), so a heading is a
 * better chunk boundary here than a fixed token window. It also gives every
 * chunk a real heading to cite, which the assignment requires.
 */
function splitByHeading(body: string): Array<{ heading: string; text: string }> {
  const lines = body.split('\n');
  const sections: Array<{ heading: string; text: string[] }> = [];
  let current: { heading: string; text: string[] } = { heading: 'Overview', text: [] };

  for (const line of lines) {
    const h2 = /^##\s+(.*)$/.exec(line);
    const h1 = /^#\s+(.*)$/.exec(line);
    if (h2 && h2[1]) {
      if (current.text.join('').trim()) sections.push(current);
      current = { heading: h2[1].trim(), text: [] };
    } else if (h1) {
      // The H1 repeats the document title; keep any preamble under "Overview".
      continue;
    } else {
      current.text.push(line);
    }
  }
  if (current.text.join('').trim()) sections.push(current);

  return sections.map((s) => ({ heading: s.heading, text: s.text.join('\n').trim() }));
}

/**
 * Decide whether a document may be cited to a customer.
 *
 * This is deliberately ordinary code rather than a model judgement. The corpus
 * contains a superseded returns policy and an unapproved migration scratchpad,
 * and neither must ever be able to win a retrieval race.
 */
export function classify(meta: DocMeta, supersededIds: Set<string>): { tier: AuthorityTier; reason: string } {
  if (meta.customer_answering === false) {
    return { tier: 'excluded', reason: 'front matter sets customer_answering: false' };
  }
  if (meta.status !== 'active') {
    return { tier: 'excluded', reason: `status is "${meta.status}", not "active"` };
  }
  if (meta.policy_authority !== 'official') {
    return { tier: 'excluded', reason: `policy_authority is "${meta.policy_authority ?? 'missing'}", not "official"` };
  }
  if (supersededIds.has(meta.document_id)) {
    return { tier: 'excluded', reason: `superseded by another document in the corpus` };
  }
  if (meta.audience === 'internal') {
    return { tier: 'agent-policy', reason: 'audience is internal: drives agent behaviour, not customer citations' };
  }
  return { tier: 'authoritative', reason: 'active, official, customer facing' };
}

/** Read every knowledge-base document and return heading-level chunks. */
export function loadCorpus(kbDir: string = KB_DIR): Chunk[] {
  const files = readdirSync(kbDir).filter((f) => f.endsWith('.md')).sort();
  const parsed = files.map((file) => {
    const raw = readFileSync(join(kbDir, file), 'utf8');
    const { data, content } = matter(raw);
    return { file, meta: data as DocMeta, content };
  });

  // A document is superseded when any other document claims to supersede it,
  // or when it names its own successor. Both directions appear in this corpus.
  const supersededIds = new Set<string>();
  for (const d of parsed) {
    if (d.meta.supersedes) supersededIds.add(d.meta.supersedes);
    if (d.meta.superseded_by) supersededIds.add(d.meta.document_id);
  }

  const chunks: Chunk[] = [];
  for (const d of parsed) {
    const { tier, reason } = classify(d.meta, supersededIds);
    for (const section of splitByHeading(d.content)) {
      if (!section.text) continue;
      chunks.push({
        id: `${d.file}#${slug(section.heading)}`,
        file: d.file,
        heading: section.heading,
        text: section.text,
        meta: d.meta,
        tier,
        tierReason: reason,
      });
    }
  }
  return chunks;
}

/** The internal escalation rules are injected into the system prompt, not retrieved. */
export function loadAgentPolicy(chunks: Chunk[]): string {
  return chunks
    .filter((c) => c.tier === 'agent-policy')
    .map((c) => `### ${c.heading}\n${c.text}`)
    .join('\n\n');
}
