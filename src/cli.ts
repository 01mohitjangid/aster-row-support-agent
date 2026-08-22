import './config/env.js';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { SupportAgent } from './agent/agent.js';
import { formatTrace } from './observability/trace.js';
import { runtimeConfig } from './config/env.js';

/**
 * Minimal terminal interface.
 *
 * The three things the assignment asks a customer to be able to see — the
 * answer, its sources, and whether a human is needed — are printed as separate
 * labelled lines rather than buried in prose.
 */
const HELP = `
Aster & Row support agent
  /debug     toggle the full structured trace for each turn
  /trace     print the trace for the previous turn
  /reset     start a new session (history and order context are cleared)
  /help      show this message
  /exit      quit
`;

async function main(): Promise<void> {
  if (!runtimeConfig().apiKey) {
    console.error('OPENAI_API_KEY is not set. Copy .env.example to .env and add your key, then re-run `npm run chat`.');
    process.exitCode = 1;
    return;
  }

  const agent = new SupportAgent();
  const rl = createInterface({ input: stdin, output: stdout });
  let sessionId = `cli-${process.pid}`;
  let debug = runtimeConfig().debugTrace;
  let lastTrace: string | null = null;

  console.log(HELP);

  for (;;) {
    const line = (await rl.question('you  > ')).trim();
    if (!line) continue;

    if (line === '/exit' || line === '/quit') break;
    if (line === '/help') {
      console.log(HELP);
      continue;
    }
    if (line === '/debug') {
      debug = !debug;
      console.log(`debug trace ${debug ? 'on' : 'off'}`);
      continue;
    }
    if (line === '/trace') {
      console.log(lastTrace ?? '(no turn yet)');
      continue;
    }
    if (line === '/reset') {
      agent.sessions.reset(sessionId);
      sessionId = `cli-${process.pid}-${Date.now()}`;
      console.log('session reset');
      continue;
    }

    const reply = await agent.respond(sessionId, line);
    lastTrace = formatTrace(reply.trace);

    console.log(`\nagent> ${reply.answer}`);
    console.log(`sources: ${reply.sources.length ? reply.sources.join(' | ') : '(none)'}`);
    console.log(`needs a human: ${reply.handoff ? `yes — ${reply.handoffReason || 'see above'}` : 'no'}\n`);
    if (debug) console.log(lastTrace + '\n');
  }

  rl.close();
}

main().catch((e: unknown) => {
  console.error(`Chat failed: ${(e as Error).message}`);
  process.exitCode = 1;
});
