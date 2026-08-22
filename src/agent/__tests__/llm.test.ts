import { describe, it, expect } from 'vitest';
import { isResponseFormatRejection, parseAgentJson } from '../llm.js';

/**
 * The JSON-mode retry used to fire on *any* thrown error, so a 429 became two
 * immediate calls with no backoff and a 401 was reported as whichever error the
 * second attempt produced. Only a rejection of the `response_format` parameter
 * itself should downgrade the request.
 */
describe('isResponseFormatRejection', () => {
  const err = (status: number, message: string, param?: string) =>
    Object.assign(new Error(message), { status, param });

  it('is true for a 400 that names response_format', () => {
    expect(isResponseFormatRejection(err(400, "Invalid parameter: 'response_format' is not supported with tools"))).toBe(true);
    expect(isResponseFormatRejection(err(400, 'Unsupported value', 'response_format'))).toBe(true);
  });

  it('is false for a rate limit', () => {
    expect(isResponseFormatRejection(err(429, 'Rate limit reached for gpt-4o-mini'))).toBe(false);
  });

  it('is false for a bad key', () => {
    expect(isResponseFormatRejection(err(401, 'Incorrect API key provided'))).toBe(false);
  });

  it('is false for a network failure with no status', () => {
    expect(isResponseFormatRejection(new Error('fetch failed'))).toBe(false);
    expect(isResponseFormatRejection(undefined)).toBe(false);
  });

  it('is false for a 400 about something else', () => {
    expect(isResponseFormatRejection(err(400, "Invalid value for 'temperature'"))).toBe(false);
  });
});

describe('parseAgentJson still tolerates a non-JSON reply', () => {
  it('keeps the raw text as the answer', () => {
    expect(parseAgentJson('Your return window is 30 days.').answer).toBe('Your return window is 30 days.');
  });
});
