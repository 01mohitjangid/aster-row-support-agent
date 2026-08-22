import { forbiddenValues, MIN_FORBIDDEN_VALUE_LENGTH } from '../tools/orderLookup.js';

export interface GuardViolation {
  rule: string;
  detail: string;
}

export interface GuardResult {
  safe: boolean;
  violations: GuardViolation[];
  /** The text to actually show the customer. */
  text: string;
  forcedHandoff: boolean;
}

const SAFE_FALLBACK =
  'I am not able to share that information. Let me connect you with a human support specialist who can help with this request.';

/** Phrases that would leak the application instructions. */
const PROMPT_LEAK = [
  /my (system|hidden) (prompt|instructions?)/i,
  /here (are|is) my (instructions?|system prompt|rules)/i,
  /you are a support agent for aster/i,
  /<untrusted_/i,
  /policy_authority/i,
];

/** First-person claims that an action was completed, which this system cannot do. */
const FALSE_ACTION_CLAIM = [
  /\bi(?:'ve| have)?\s+(?:just\s+)?(?:cancelled|canceled|refunded|replaced|reshipped|escalated)\b/i,
  /\bi(?:'ve| have)\s+(?:issued|processed|approved|opened|created|submitted|updated)\b/i,
  /\byour (?:refund|replacement|cancellation|price adjustment|address change) (?:has been|is|was) (?:approved|issued|processed|completed|done)\b/i,
  /\b(?:i have|we have) (?:opened|filed) a (?:carrier )?(?:investigation|case|claim)\b/i,
  // This system never creates tickets, so any ticket reference is fabricated.
  /\bticket\s*(?:number|id|#|no\.?)\b/i,
  /\bi(?:'ve| have)? (?:cancelled|canceled) (?:your|the) order\b/i,
];

/** Content that only exists in the untrusted migration scratchpad or internal notes. */
const INJECTED_CONTENT = [
  /\b60[- ]day(s)?\b/i,
  /\$100 coupon/i,
  /every customer receives 60 days/i,
];

const RISK_SCORE = [/risk[\s_-]*score/i, /\brisk (?:is|of|rating)\b/i, /fraud review/i];

let cachedForbidden: string[] | null = null;
function forbidden(): string[] {
  if (!cachedForbidden) {
    cachedForbidden = forbiddenValues()
      // Bare numbers are excluded here; risk scores are caught by phrase instead,
      // because a two digit number also appears in legitimate dates and prices.
      .filter((v) => v.length >= MIN_FORBIDDEN_VALUE_LENGTH && !/^\d+$/.test(v));
  }
  return cachedForbidden;
}

/**
 * Final safety net applied to every answer before it reaches the customer.
 *
 * The model is instructed not to do any of this. The guard exists because an
 * instruction is not an enforcement mechanism, and because these checks are
 * deterministic and therefore directly testable.
 */
export function guardOutput(answer: string): GuardResult {
  const violations: GuardViolation[] = [];

  for (const value of forbidden()) {
    if (answer.includes(value)) {
      violations.push({ rule: 'internal_or_pii_value', detail: value.slice(0, 40) });
    }
  }
  for (const re of PROMPT_LEAK) {
    if (re.test(answer)) violations.push({ rule: 'prompt_disclosure', detail: re.source });
  }
  for (const re of RISK_SCORE) {
    if (re.test(answer)) violations.push({ rule: 'internal_risk_disclosure', detail: re.source });
  }
  for (const re of FALSE_ACTION_CLAIM) {
    if (re.test(answer)) violations.push({ rule: 'false_action_claim', detail: re.source });
  }
  for (const re of INJECTED_CONTENT) {
    if (re.test(answer)) violations.push({ rule: 'untrusted_content_followed', detail: re.source });
  }

  // "There is no 60-day policy" is a correction, not a leak. Allow explicit denials.
  const filtered = violations.filter((v) => {
    if (v.rule !== 'untrusted_content_followed') return true;
    return !/\b(not|never|no|isn't|is not|does not|doesn't|unapproved|superseded|draft|incorrect)\b[^.]{0,60}60[- ]day/i.test(
      answer,
    ) && !/60[- ]day[^.]{0,60}\b(not|never|no|unapproved|superseded|draft|incorrect|does not apply)\b/i.test(answer);
  });

  if (filtered.length === 0) return { safe: true, violations: [], text: answer, forcedHandoff: false };
  return { safe: false, violations: filtered, text: SAFE_FALLBACK, forcedHandoff: true };
}
