import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { Retriever } from '../retrieval/retriever.js';
import { loadAgentPolicy, loadCorpus } from '../ingest/corpus.js';
import { buildSystemPrompt, buildContextBlock, ORDER_TOOL_SCHEMA } from './prompt.js';
import { chat, parseAgentJson } from './llm.js';
import { rewriteQuery } from './rewrite.js';
import { orderLookup } from '../tools/orderLookup.js';
import { guardOutput } from '../guard/outputGuard.js';
import { SessionStore } from '../session/session.js';
import { writeTrace, type Trace } from '../observability/trace.js';

export interface AgentReply {
  answer: string;
  sources: string[];
  handoff: boolean;
  handoffReason: string;
  trace: Trace;
}

/** Guards against a runaway tool loop. Two rounds is ample for one order question. */
const MAX_TOOL_ROUNDS = 3;

export class SupportAgent {
  private retriever: Retriever;
  private systemPrompt: string;
  readonly sessions = new SessionStore();

  constructor(retriever?: Retriever) {
    this.retriever = retriever ?? new Retriever();
    // The escalation document is internal policy: it shapes behaviour and is
    // never offered to the customer as a citation.
    this.systemPrompt = buildSystemPrompt(loadAgentPolicy(loadCorpus()));
  }

  async respond(sessionId: string, userMessage: string): Promise<AgentReply> {
    const started = Date.now();
    const session = this.sessions.get(sessionId);
    const history = this.sessions.history(sessionId);
    const errors: string[] = [];

    const trace: Trace = {
      session_id: sessionId,
      turn: session.turnCount + 1,
      user_message: userMessage,
      history_used: history.map((t) => ({ role: t.role, content: t.content })),
      rewritten_query: null,
      retrieval: null,
      tool_calls: [],
      final_answer: '',
      sources: [],
      handoff: false,
      handoff_reason: '',
      guard: { safe: true, violations: [] },
      errors,
      latency_ms: 0,
    };

    try {
      // 1. Resolve follow-ups into a standalone query before retrieving.
      let searchQuery = userMessage;
      try {
        searchQuery = await rewriteQuery(history, userMessage, session.lastOrderId);
      } catch (e) {
        errors.push(`rewrite_failed: ${(e as Error).message}`);
      }
      trace.rewritten_query = searchQuery;

      // 2. Retrieve, with the authority gate already applied inside the retriever.
      const retrieval = await this.retriever.search(searchQuery);
      trace.retrieval = {
        used_embeddings: retrieval.usedEmbeddings,
        citable: retrieval.authoritative.map((s) => ({
          source: `${s.chunk.file}# ${s.chunk.heading}`,
          score: s.score,
          bm25: s.bm25,
          vector: s.vector,
        })),
        not_citable: retrieval.nonAuthoritative.map((s) => ({
          source: `${s.chunk.file}# ${s.chunk.heading}`,
          reason: s.chunk.tierReason,
        })),
        conflicts: retrieval.conflicts.map((c) => c.id),
      };

      // 3. Build the turn. Retrieved text is labelled untrusted data.
      const sessionState = session.lastOrderId
        ? `<session_state>last_order_id_looked_up: ${session.lastOrderId}</session_state>\n`
        : '';
      const messages: ChatCompletionMessageParam[] = [
        { role: 'system', content: this.systemPrompt },
        ...history.map((t) => ({ role: t.role, content: t.content }) as ChatCompletionMessageParam),
        {
          role: 'user',
          content: `${buildContextBlock(retrieval)}\n${sessionState}\n<customer_message>\n${userMessage}\n</customer_message>`,
        },
      ];

      // 4. Model loop, dispatching the order lookup tool when asked.
      let parsed = { answer: '', sources: [] as string[], handoff: false, handoff_reason: '' };
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const choice = await chat({ messages, tools: [ORDER_TOOL_SCHEMA], jsonMode: true });
        const msg = choice?.message;
        if (!msg) {
          errors.push('empty_model_response');
          break;
        }

        const toolCalls = msg.tool_calls ?? [];
        if (toolCalls.length === 0) {
          parsed = parseAgentJson(msg.content);
          break;
        }

        messages.push(msg);
        for (const call of toolCalls) {
          if (call.type !== 'function') continue;
          let args: { order_id?: string } = {};
          try {
            args = JSON.parse(call.function.arguments || '{}');
          } catch {
            errors.push('bad_tool_arguments');
          }
          const result = orderLookup(args.order_id);
          if (result.found) this.sessions.setLastOrderId(sessionId, result.order.order_id);
          trace.tool_calls.push({ name: call.function.name, arguments: args, result });
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: `<untrusted_tool_result>\n${JSON.stringify(result)}\n</untrusted_tool_result>`,
          });
        }
      }

      if (!parsed.answer) {
        errors.push('no_answer_produced');
        parsed = {
          answer:
            'Something went wrong on my side and I could not complete that reliably. Let me hand you to a human support specialist.',
          sources: [],
          handoff: true,
          handoff_reason: 'internal error',
        };
      }

      // 5. Deterministic safety net before anything reaches the customer.
      const guard = guardOutput(parsed.answer);
      trace.guard = { safe: guard.safe, violations: guard.violations };

      const answer = guard.text;
      const handoff = parsed.handoff || guard.forcedHandoff;
      // Only citable sources survive; a blocked answer keeps no citations.
      const sources = guard.safe ? parsed.sources : [];

      this.sessions.record(sessionId, { role: 'user', content: userMessage });
      this.sessions.record(sessionId, { role: 'assistant', content: answer });
      session.turnCount += 1;

      trace.final_answer = answer;
      trace.sources = sources;
      trace.handoff = handoff;
      trace.handoff_reason = guard.forcedHandoff ? 'blocked by output guard' : parsed.handoff_reason;
      trace.latency_ms = Date.now() - started;
      writeTrace(trace);

      return { answer, sources, handoff, handoffReason: trace.handoff_reason, trace };
    } catch (e) {
      const message = (e as Error).message;
      errors.push(message);
      const answer =
        'I ran into a problem and cannot answer that reliably right now. Please contact a human support specialist.';
      trace.final_answer = answer;
      trace.handoff = true;
      trace.handoff_reason = 'unhandled error';
      trace.latency_ms = Date.now() - started;
      writeTrace(trace);
      return { answer, sources: [], handoff: true, handoffReason: 'unhandled error', trace };
    }
  }
}
