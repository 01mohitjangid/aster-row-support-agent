import { config } from 'dotenv';

/**
 * Load `.env` before anything reads process.env.
 *
 * Every entry point imports this module first. Modules that need a model name
 * or a key read it lazily inside a function rather than at import time, so a
 * missed import order can never silently fall back to a default.
 */
config();

export interface RuntimeConfig {
  apiKey: string | undefined;
  baseURL: string | undefined;
  chatModel: string;
  embedModel: string;
  debugTrace: boolean;
}

export function runtimeConfig(): RuntimeConfig {
  return {
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL,
    chatModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    embedModel: process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-small',
    debugTrace: process.env.DEBUG_TRACE === '1',
  };
}

/** Throws with a setup hint rather than a raw SDK error. */
export function requireApiKey(): string {
  const key = runtimeConfig().apiKey;
  if (!key) {
    throw new Error(
      'OPENAI_API_KEY is not set. Copy .env.example to .env and add your key, then re-run.',
    );
  }
  return key;
}
