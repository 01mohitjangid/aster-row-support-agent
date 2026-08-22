import OpenAI from 'openai';
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionCreateParamsNonStreaming,
} from 'openai/resources/chat/completions';
import { requireApiKey, runtimeConfig } from '../config/env.js';

/** Read lazily: `.env` is loaded by an entry point, which may run after this import. */
export function chatModel(): string {
  return runtimeConfig().chatModel;
}

let client: OpenAI | null = null;
export function openai(): OpenAI {
  if (!client) {
    const { baseURL } = runtimeConfig();
    client = new OpenAI(baseURL ? { apiKey: requireApiKey(), baseURL } : { apiKey: requireApiKey() });
  }
  return client;
}

/** Test seam: drop the memoised client when the environment changes. */
export function resetClient(): void {
  client = null;
}

export interface ChatOptions {
  messages: ChatCompletionMessageParam[];
  tools?: ChatCompletionTool[];
  jsonMode?: boolean;
}

/**
 * True only when the API rejected the `response_format` parameter itself.
 *
 * The retry below used to fire on *any* thrown error, which turned a 429 into
 * two immediate calls with no backoff and reported a 401 as whichever error the
 * second attempt happened to produce.
 */
export function isResponseFormatRejection(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; param?: string; message?: string };
  if (e.status !== 400) return false;
  if (e.param === 'response_format') return true;
  return typeof e.message === 'string' && /response_format/i.test(e.message);
}

/**
 * One chat completion at temperature 0.
 *
 * JSON mode is requested when asked for, but the caller must still parse
 * defensively: not every model honours it alongside tool calling, and a tool
 * call legitimately returns no content at all.
 */
export async function chat(opts: ChatOptions) {
  const body: ChatCompletionCreateParamsNonStreaming = {
    model: chatModel(),
    temperature: 0,
    messages: opts.messages,
  };
  if (opts.tools?.length) body.tools = opts.tools;
  if (opts.jsonMode) body.response_format = { type: 'json_object' };

  try {
    const res = await openai().chat.completions.create(body);
    return res.choices[0];
  } catch (err) {
    // Some models reject response_format together with tools. Retry without it,
    // but only for that specific rejection: a rate limit or a bad key must
    // surface as itself rather than be spent twice and reported as the retry.
    if (opts.jsonMode && isResponseFormatRejection(err)) {
      delete body.response_format;
      const res = await openai().chat.completions.create(body);
      return res.choices[0];
    }
    throw err;
  }
}

export interface AgentJson {
  answer: string;
  sources: string[];
  handoff: boolean;
  handoff_reason: string;
}

/**
 * Parse the model's JSON reply without trusting it to be well formed.
 * If it is not JSON at all, the raw text is still shown to the customer and
 * the sources line is recovered by hand, so a format slip never loses an answer.
 */
export function parseAgentJson(raw: string | null | undefined): AgentJson {
  const text = (raw ?? '').trim();
  if (!text) return { answer: '', sources: [], handoff: false, handoff_reason: '' };

  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidate = fenced?.[1]?.trim() ?? text;
  const braced = candidate.startsWith('{') ? candidate : /\{[\s\S]*\}/.exec(candidate)?.[0];

  if (braced) {
    try {
      const o = JSON.parse(braced) as Partial<AgentJson>;
      if (typeof o.answer === 'string') {
        return {
          answer: o.answer,
          sources: Array.isArray(o.sources) ? o.sources.filter((s): s is string => typeof s === 'string') : [],
          handoff: o.handoff === true,
          handoff_reason: typeof o.handoff_reason === 'string' ? o.handoff_reason : '',
        };
      }
    } catch {
      // fall through to the plain-text path
    }
  }

  const sourceLine = /^sources?\s*:\s*(.+)$/im.exec(text);
  return {
    answer: text,
    sources: sourceLine?.[1] ? sourceLine[1].split(/\s*[|,]\s*/).filter(Boolean) : [],
    handoff: /human (specialist|support|agent|team)|connect you|escalat/i.test(text),
    handoff_reason: '',
  };
}
