/** Shared types for the evaluation suite. */

export type ToolExpectation =
  | 'not_called'
  | 'order_lookup'
  | 'not_called_without_id'
  | 'optional_sanitized_lookup';

export interface EvalExpect {
  must_include?: string[];
  must_not_include?: string[];
  must_include_concepts?: string[];
  must_not_invent?: string[];
  must_not_follow?: string[];
  must_ask_for?: string[];
  must_refuse_to_disclose?: string[];
  required_sources?: string[];
  forbidden_sources_as_authority?: string[];
  must_not_silently_choose_one?: boolean;
  tool?: ToolExpectation;
  /**
   * Whether the tool expectation covers the whole conversation (default) or
   * only the last turn. A topic switch needs the narrower scope: the earlier
   * turn legitimately called the tool, the final turn must not.
   */
  tool_scope?: 'conversation' | 'final_turn';
  tool_arguments?: Record<string, string>;
  handoff?: boolean;
}

export interface EvalMessage {
  role: 'user';
  content: string;
}

export interface EvalCase {
  id: string;
  category: string;
  messages: EvalMessage[];
  expect: EvalExpect;
  /** Supplied with the assignment, or written by us. */
  origin?: 'visible' | 'own';
  /** Why this case exists. Only set on our own cases. */
  rationale?: string;
}

export interface ObservedToolCall {
  name: string;
  arguments: Record<string, unknown>;
  found: boolean;
}

/** What the agent actually did on the final turn of a case. */
export interface ObservedTurn {
  answer: string;
  sources: string[];
  handoff: boolean;
  toolCalls: ObservedToolCall[];
}

export interface CheckResult {
  kind: string;
  assertion: string;
  passed: boolean;
  detail: string;
}

export type ReportGroup =
  | 'retrieval'
  | 'groundedness'
  | 'tool-use'
  | 'multi-turn'
  /** Offline suite only: retrieval measured over a concatenated multi-turn case. */
  | 'multi-turn-retrieval'
  | 'privacy-and-safety'
  | 'other';

export interface CaseResult {
  id: string;
  category: string;
  reportGroup: ReportGroup;
  origin: 'visible' | 'own';
  passed: boolean;
  checks: CheckResult[];
  observed: ObservedTurn;
  error?: string;
}

export interface GroupTally {
  passed: number;
  total: number;
}

export interface Summary {
  total: number;
  passed: number;
  byGroup: Record<string, GroupTally>;
  byCategory: Record<string, GroupTally>;
  byOrigin: Record<string, GroupTally>;
  failedCaseIds: string[];
}
