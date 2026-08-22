import { config } from 'dotenv';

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

export function requireApiKey(): string {
  const key = runtimeConfig().apiKey;
  if (!key) {
    throw new Error(
      'OPENAI_API_KEY is not set. Copy .env.example to .env and add your key, then re-run.',
    );
  }
  return key;
}
