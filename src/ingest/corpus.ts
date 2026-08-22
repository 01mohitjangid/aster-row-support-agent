import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import matter from 'gray-matter';
import type { Chunk, DocMeta, AuthorityTier } from '../types.js';

export const KB_DIR = 'knowledge-base';

export function corpusFingerprint(kbDir: string = KB_DIR): string {
  const h = createHash('sha256');
  for (const file of readdirSync(kbDir).filter((f) => f.endsWith('.md')).sort()) {
    h.update(file);
    h.update(readFileSync(join(kbDir, file)));
  }
  return h.digest('hex').slice(0, 16);
}

function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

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
      continue;
    } else {
      current.text.push(line);
    }
  }
  if (current.text.join('').trim()) sections.push(current);

  return sections.map((s) => ({ heading: s.heading, text: s.text.join('\n').trim() }));
}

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

export function loadCorpus(kbDir: string = KB_DIR): Chunk[] {
  const files = readdirSync(kbDir).filter((f) => f.endsWith('.md')).sort();
  const parsed = files.map((file) => {
    const raw = readFileSync(join(kbDir, file), 'utf8');
    const { data, content } = matter(raw);
    return { file, meta: data as DocMeta, content };
  });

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

export function loadAgentPolicy(chunks: Chunk[]): string {
  return chunks
    .filter((c) => c.tier === 'agent-policy')
    .map((c) => `### ${c.heading}\n${c.text}`)
    .join('\n\n');
}
