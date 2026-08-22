import OpenAI from 'openai';
import { requireApiKey, runtimeConfig } from '../config/env.js';

/** Read lazily so `.env` loading in an entry point is always in time. */
export function embedModel(): string {
  return runtimeConfig().embedModel;
}

let client: OpenAI | null = null;
function openai(): OpenAI {
  if (!client) {
    const { baseURL } = runtimeConfig();
    client = new OpenAI(baseURL ? { apiKey: requireApiKey(), baseURL } : { apiKey: requireApiKey() });
  }
  return client;
}

/** Embed a batch of strings. The corpus is embedded once and cached on disk. */
export async function embed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const res = await openai().embeddings.create({ model: embedModel(), input: texts });
  return res.data.map((d) => d.embedding);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
