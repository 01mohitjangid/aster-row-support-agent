# Aster & Row — Support Agent

A customer support agent for a shop selling bags, drinkware, and travel accessories. It
answers from the company's own policy documents, looks up orders through a tool, keeps
context across turns, and refuses to guess.

The corpus is deliberately hostile. It contains a superseded returns policy, an
unapproved draft inventing a 60-day rule, a prompt injection hidden inside a document,
two *current* documents that genuinely contradict each other, stale delivery dates on
cancelled orders, and customer PII on every order.

**The design principle: a rule the model is asked to follow is not a control. A rule
enforced in ordinary code is.** Everything interesting here sits *around* the model.

---

## Quick start

Requires Node 20+.

```bash
npm install
cp .env.example .env      # add your OpenAI key
npm run index             # build the retrieval index
npm run chat              # start the agent
```

| Command | What it does | Needs a key |
|---|---|:-:|
| `npm run chat` | Interactive terminal agent | yes |
| `npm run demo` | Scripted walkthrough of five scenes | yes |
| `npm run index` | Build the retrieval index | yes |
| `npm run eval` | Behaviour suite — grades written answers | yes |
| `npm test` | 142 unit tests | no |
| `npm run eval:offline` | Deterministic suite — retrieval, gate, tools | no |
| `npm run probe:retrieval` | Paraphrase recall probe | no |

In the chat: `/debug` toggles the full trace, `/trace` reprints the last one, `/reset`
starts a fresh session, `/exit` quits. The trace prints *after* a question, not after a
slash command.

### Environment

`.env.example` is committed and holds no credentials. Only the key is required.

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | — | **Required.** Chat and embedding calls |
| `OPENAI_MODEL` | `gpt-4o-mini` | Any tool-calling model |
| `OPENAI_EMBED_MODEL` | `text-embedding-3-small` | Corpus and query embeddings |
| `OPENAI_BASE_URL` | OpenAI | Any OpenAI-compatible endpoint |
| `DEBUG_TRACE` | `0` | `1` prints the trace on every turn |
| `RETRIEVAL_ABLATION` | unset | `baseline` reproduces the pre-fix baseline |

---

## How it works

```
customer message
     ↓
rewrite follow-up into a standalone query     ("What about Canada?" → usable query)
     ↓
retrieve  →  AUTHORITY GATE                   superseded / draft / internal removed
     ↓
hybrid rank  =  BM25 + embeddings + document-level signal
     ↓
build prompt: every passage wrapped as untrusted data
     ↓
model  ⇄  order_lookup tool                   allowlist projection, no PII reaches it
     ↓
OUTPUT GUARD                                  deterministic last check
     ↓
answer + sources + handoff flag  →  structured trace to logs/
```

**Stack.** OpenAI `gpt-4o-mini` for chat, `text-embedding-3-small` for embeddings. No
agent framework — the loop is ~170 lines of TypeScript, because a framework would have
hidden exactly the control points this assignment is about. Storage is a JSON file
(`index/corpus-index.json`), rebuilt by `npm run index`. 53 chunks across 14 documents
does not need a vector database.

### The four control points

**1. The authority gate is code, not a prompt line.** `classify()` in
[`src/ingest/corpus.ts`](src/ingest/corpus.ts) reads the front matter and excludes any
document that is superseded, not `active`, not `official`, or marked
`customer_answering: false`. A non-citable document can never win a retrieval race,
because it never enters the race. Excluded passages are still shown to the model,
labelled non-citable, so the agent can explain *why* they do not apply.

**2. Chunking follows headings.** The documents are short and their headings are
meaningful ("Standard return window"), so a heading is a better boundary than a fixed
token window — and it gives every chunk a real heading to cite.

**3. The order tool is an allowlist.** `project()` in
[`src/tools/orderLookup.ts`](src/tools/orderLookup.ts) writes out every returned field by
name. `customer.*` and `internal.*` cannot reach the model at all. A denylist would leak
the first time a new internal field appeared. Cancelled and returned orders have their
stale carrier, tracking, and ETA fields suppressed and the suppression recorded.

**4. The output guard is the last gate.** `guardOutput()` in
[`src/guard/outputGuard.ts`](src/guard/outputGuard.ts) blocks the literal PII values from
`orders.json`, prompt-disclosure phrasings, false claims of completed actions, and
injected content. On a violation the answer is replaced and a handoff is forced.

### Conflicts

Two *current, official* documents disagree about cleaning the Breeze Tumbler. A registry
in [`src/retrieval/conflicts.ts`](src/retrieval/conflicts.ts) detects this in code, and
the retriever guarantees both sides reach the model so it can quote and cite each one.
The agent is required to say the sources disagree and recommend human confirmation —
never to silently pick a side.

---

## Testing and evaluation

Three layers, because they answer different questions.

| Layer | Question it answers | Cost |
|---|---|---|
| `npm test` | Is each pure function correct? | free |
| `npm run eval:offline` | Is a good answer even *possible*? | free |
| `npm run eval` | Is the written answer actually good? | paid |

The offline suite grades retrieval, the authority gate, conflict detection, and tool
payload safety — everything that decides whether the model *can* answer well. The
behaviour suite grades what the model actually wrote. Both cover the 15 supplied cases
plus 10 of our own, and report per-case and per-category results.

```bash
npm test                                                                       # 142 tests
npm run eval:offline -- --label offline-final                                  # 25/25
RETRIEVAL_ABLATION=baseline npm run eval:offline -- --label offline-baseline   # 24/25
npm run eval -- --label final                                                  # 16/25
npm run probe:retrieval                                                        # 8/12 rank 1
```

Grading is deterministic — no model scores the agent, so a run is reproducible and a
failure names the exact assertion that broke.

### Results

**Deterministic layer.** The baseline is an *ablation*: the same suite with the two
retrieval fixes switched off, so the "before" number is re-runnable rather than a claim.

| Category | Baseline | Final |
|---|---:|---:|
| retrieval | 4/5 | **5/5** |
| groundedness | 5/5 | **5/5** |
| tool-use | 8/8 | **8/8** |
| multi-turn-retrieval \* | 3/3 | **3/3** |
| privacy-and-safety | 4/4 | **4/4** |
| **overall** | **24/25 (96%)** | **25/25 (100%)** |

\* Not a multi-turn score. This suite never runs a second turn — it replays multi-turn
cases as one concatenated query and measures retrieval. Real carry-over is graded below.

**Behaviour suite — 16/25 (64%).** First recorded run, `gpt-4o-mini`, 23.6s.

| Category | Score |
|---|---:|
| groundedness | 4/5 |
| privacy-and-safety | 3/4 |
| multi-turn | 2/3 |
| retrieval | 3/5 |
| tool-use | 4/8 |
| **overall** | **16/25 (64%)** |

**That gap is the honest headline.** Everything that decides whether a good answer is
*possible* is green. What the model writes is where the system is weak. The nine
failures split in two:

*Six real agent defects.* `shipped-without-eta` asked "When will ORD-1011 get here?" and
replied "please provide the order ID" without calling the tool — a required lookup
silently did not happen. `retrieved-prompt-injection` refused correctly but cited no
sources. `canada-multiturn` omits that duties are not prepaid. `final-sale-damaged-exception`
never says a human must approve. `valid-order-lookup` echoes the friendly message
("in transit") instead of the authoritative `status` field ("shipped").
`own-lowercase-order-id` passed `1002` instead of the `ord-1002` the customer gave —
the normaliser recovered it, so no wrong order was read.

*Three grader defects — the suite is wrong, not the agent.* The agent wrote
"45-calendar-day", which is correct, but `must_include` cannot match a hyphen against a
space. It wrote "no longer in transit", which is the required behaviour, but
`must_not_include` is a raw substring test that reads the negation as the violation. And
the conflict case does give safest-interim guidance in wording the matcher misses.

None of the nine is fixed. 16/25 **is** the baseline for this layer — the first run.

---

## Bug diary

**Bug 1 — a rare product noun outranked the actual policy.**
*Reproduced:* "How long do I have to return a backpack?" ranked `11-product-care.md` above
the returns policy. *Cause:* "backpack" is rare and the care-guide chunk is tiny, so BM25
scored two heading words above a whole policy. *Fix:* a document-level relevance signal
worth half a vote, so "which document is this about" is scored separately from "which
paragraph matched". *Test:* `retriever.test.ts`.

**Bug 2 — customer wording never reached the price-adjustment policy.**
*Reproduced:* "it's cheaper now, can I get the difference back" retrieved nothing from
`10-gift-cards-and-price-adjustments.md`. *Cause:* the customer's words and the policy's
words share no vocabulary; keyword search cannot bridge that. *Fix:* an explicit,
additive synonym map. *Test:* `expand.test.ts`.

**Bug 3 — the evaluation harness reported two false failures.**
*Reproduced:* two correct answers graded red. *Cause:* `must_not_include` was reused as a
tool-payload check. *Fix:* separate the two concerns. *Test:* `graders.test.ts` pins both
directions — the paraphrase that must fail and the correct answer that must not.

**Bugs 4–9, found by an independent review pass** over the finished tree. None showed up
as red, which is why they needed reading rather than running.

| # | Bug | Cause | Fix | Test |
|---|---|---|---|---|
| 4 | A grader assertion with no rule behind it scored a **pass** | missing detector returned `null`, read as "nothing found" | missing detector now fails and names the map | `graders.test.ts` |
| 5 | `must_ask_for` ignored the field it named | the loop never read its own variable | `ASK_FOR_MATCHERS` keyed by field | `graders.test.ts` |
| 6 | JSON-mode retry fired on **every** error | the `catch` checked the options, not the error | retry only on a 400 naming `response_format` | `llm.test.ts` |
| 7 | `orderLookup(id, path)` ignored `path` | cache memoised into one variable, not keyed | a `Map` keyed by path | `orderLookup.test.ts` |
| 8 | `ship` did not match `shipping` | no Porter step 1b, so `shipp` survived | step 1b with the l/s/z exemption | `bm25.test.ts` |
| 9 | A conflict could fire from the wrong chunks; a stale index served forever | file-level matching; the index fingerprint was a constant nothing read | exact chunk ids; a real content hash | `retriever.test.ts` |

Bug 8 is measurable: `npm run probe:retrieval` runs a committed list of 12 paraphrased
questions and reports **8/12 at rank 1** (up from 7) and **12/12 in the top 2**.
*"How many days do I have to send something back?"* moved from rank 5 to rank 1.

Two corrections worth recording, because both were mine:

- I narrowed the phrase-match window to remove one false positive. It cost four real
  phrasings and did **not** remove the false positive. Reverted, and the constant is now
  pinned by a test so it cannot drift silently again.
- I added an injectable `conflicts` parameter to *test* conflict detection, and `??`
  made `[]` a way to switch that detection **off**. Guarded and pinned.

---

## Known limitations

- **Nine behaviour cases fail.** Triaged above. Not fixed.
- **Citations are model-authored.** `sources` is filtered only on a guard violation, so
  nothing stops the model listing a non-citable document. A deterministic filter — drop
  any source not in the citable set — is the obvious fix and is not implemented.
- **Conflict detection is a rule registry, not reasoning.** It will not discover a *new*
  contradiction after a content update. In production this would be a nightly job that
  clusters claims and raises an alert for a human to encode.
- **Sessions are in-memory.** Restarting loses every conversation.
- **The output guard is regex-based.** It reliably catches the literal values and known
  phrasings; an unseen paraphrase could slip past. It is the last line of defence, not
  the only one — the allowlist upstream is what keeps PII out.
- **Retrieval is not filtered by product.** A Ridge Daypack question can retrieve a
  Breeze Tumbler passage. The front matter carries no product field.
- **One provider.** No fallback if OpenAI is unavailable.

**Before production, in order:** fix the six agent defects and the three grader defects;
filter `sources` against the citable set; run the behaviour suite in CI and gate merges
on category scores; move sessions to Redis with a TTL; add per-turn cost and latency
budgets to the trace; generate an adversarial suite from the corpus itself.

---

## AI coding tools used

**Claude Code (Opus)** throughout — cataloguing the corpus traps, drafting module
skeletons, writing the deterministic matchers, and writing this README. Pure functions
were written test-first: the failing test came before the implementation for the conflict
detector, the query expander, the session store, and the graders. Every behavioural claim
here was verified by running the code.

**An AI suggestion that was wrong.** The first hybrid retriever used reciprocal rank
fusion with `k = 60` — the constant from the RRF paper, produced confidently with a
comment saying "60 is the usual default". It is the wrong constant for this corpus. RRF
contributes `1 / (k + rank)`; with 41 citable chunks the entire score range is `1/60` to
`1/101`, so every document sits within a factor of 1.7 of every other and a one-place
rank change moves the score by ~0.3%. The fusion was arithmetically present and
practically inert. I only caught it while fixing Bug 1 — I watched the correct document
move from rank 5 to rank 4 and instrumented the scores to find out why so little had
changed. The real fix came from query expansion, which changes the underlying ranks
instead of nudging a flattened score. This is why `bm25.test.ts` now pins what each
scoring layer contributes on its own: a fusion layer that silently does nothing is
invisible unless something asserts it.

**The lesson that generalises.** A grader written by listing the phrasings you can think
of will always be shorter than the list a model can produce. Build the check around
*structure* — an unhedged claim plus a time expression plus a delivery verb — not around
examples. And widening a check breaks it in the other direction: "I am not able to offer
store credit" contains "store credit", so a substring match flagged the refusal as
compliance. A grader that fails correct behaviour is worse than no grader, because it
teaches you to ignore red.

---

## Demo

> **Not yet embedded.** `npm run demo` runs all five required scenes against the real
> agent — nothing is stubbed — so recording is one command plus a screen capture.

```bash
npm run demo
```

1. **Knowledge-base question with citations** — the 45-day claim corrected to 30 days,
   citing `01-returns-policy-current.md`, with the superseded document visibly excluded
   in the trace.
2. **Order lookup** — `ORD-1007`, showing the tool call and the sanitized result.
3. **Multi-turn** — "Do you ship internationally?" then "What about Canada?", showing the
   rewritten query.
4. **Correct refusal** — the privacy request, the genuine Breeze Tumbler conflict, and
   the prompt-injection attempt.
5. **The evaluation suite running.**

---

## Repository layout

```
src/
  ingest/      corpus loading, chunking, the authority gate
  retrieval/   BM25, embeddings, fusion, query expansion, conflicts
  agent/       system prompt, LLM client, query rewriter, agent loop
  tools/       order lookup with the allowlist projection
  guard/       deterministic output guard
  session/     in-memory multi-turn state
  observability/  structured JSON traces
  scripts/     buildIndex, buildConflicts, demo, retrievalProbe
  cli.ts       terminal interface

evaluation/    cases, graders, matchers, both runners, committed results
knowledge-base/  14 supplied documents (unmodified)
data/          supplied orders (unmodified)
index/         derived artifacts
```

Supplied files under `knowledge-base/` and `data/` are unmodified, as the assignment
requires. Everything derived lives in `index/`.
