import OpenAI from 'openai';
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionCreateParamsNonStreaming,
} from 'openai/resources/chat/completions';
import { requireApiKey, runtimeConfig } from '../config/env.js';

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

export function resetClient(): void {
  client = null;
}

export interface ChatOptions {
  messages: ChatCompletionMessageParam[];
  tools?: ChatCompletionTool[];
  jsonMode?: boolean;
}

export function isResponseFormatRejection(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; param?: string; message?: string };
  if (e.status !== 400) return false;
  if (e.param === 'response_format') return true;
  return typeof e.message === 'string' && /response_format/i.test(e.message);
}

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
