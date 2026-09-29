# Delivery

The split between repos, the order of pull requests, what each touches, how
the result is measured, and what can go wrong.

## Split between repos

**deep.agent** takes what every product would need the same way
(`deep.agent/docs/brief.md` → "Reusable vs product"; `AGENTS.md` → "Nothing
product-specific belongs here"): transcript-to-transcript functions over
`ProviderMessage[]`, question and state builders as pure strings and JSON,
and no client, no persistence, no identity — the same boundary the compaction
helper already keeps (`docs/usage.md` → "Compact retained context"). Its
identity document's taint rule — a derived artifact inherits the most
restrictive classification of its inputs — is what the row's basis columns
implement on Nessie's side.

**Nessie** keeps the Jev client and the shared helper, the row and its job,
disclosure, lanes, attribution, the flags, the event and the admin surface.
Nessie runs its own loop (`worker/src/run/agentic-loop.ts`) and imports one
thing from `@deep/agent` (`worker/src/run/context-compaction.ts:1-11`); that
stays so.

## Pull requests, in order

**D1 — deep.agent: pruning and the pinned slice.** `context-pruning.ts`:
`selectPrunableGroups(messages, { protectNewestGroups, isPinned })` returning
`[{ id, group, tokens }]` with stable ids; `applyPruningDecisions(messages,
decisions, { truncateHeadChars: 300 })` returning the rebuilt transcript with
groups whole, a dropped call's assistant text kept as a plain turn, and the
omission marker with its source list; `reductionRatio(before, after)`.
`selectCompactionSlice` gains `pin?: (message) => boolean`. `context-window.ts`
gains the 0.75 / 0.5 fractions, `outputReserveTokens` and `maxInputTokens`.
Exported from `index.ts`; `node:test` coverage including the non-English
fixtures. The helper stays ignorant of Nessie's tool-images turns; Nessie's
wrapper keeps `withoutOrphanedToolImages` (`context-compaction.ts:41-43`).

**D2 — deep.agent: questions and state.** `context-pruning-questions.ts`:
`pruningQuestions(item)` (the two texts), `fitPruningState(items, { maxBytes })`
(the staged collapse: 400, then 200, then 80 characters, oldest first),
`chunkPruningItems(items, { maxItemBytes, maxChunkBytes })`. Pure; tested on
byte budgets with multibyte text.

**Pin bump.** `worker/package.json:30` moves to the D2 commit. The seven
commits already past the pin are learning proposals and skill artifacts and
do not touch compaction; the bump is reviewed as such.

**N1 — Nessie: transcript boundary.** `worker/src/run/context-window.ts`
(fractions, reserve, discovered `maxInputTokens`, the calibration ratio);
`worker/src/run/context-pruning.ts` (candidates → the shared helper's
`checkEach` on `inference.decide` → decisions → apply → event);
`run-loop-lifecycle.ts:58-72` runs the pruning step before
`runContextCompaction`; `agentic-loop.ts` passes the pin predicate and the
`compacting` status; `follow-up-review.ts` / `run-decisions.ts` comments;
`ThinkingStatusSchema` and the admin's status line;
`NESSIE_FAST_COMPACTION=off|shadow|on`; `docs/deployment/configuration.md`.

**N2 — Nessie: conversation boundary.** The migration for
`conversation_context_checkpoints`; `worker/src/run/execute/conversation-checkpoint.ts`
(read, validate, admit, render); `prompt.ts` (the state block, decision
rendering, the cut, the raw fallback cap); the `conversation.context.compact`
job and its enqueue from `completion-followup.ts`; the run-start fallback in
`run-setup.ts`; `conversation-window.ts` and its test removed;
`NESSIE_CONVERSATION_CONTEXT=window|checkpoint`; the standards below.

**N3 — Nessie: the boundary's shrink call.** After agent C's second PR
(`Run.activeToolIds`, the sticky seed): the conversation boundary calls C's
`shrinkStickyToolSet` and writes the result onto the terminal run's row (the
end-of-run job) or into the seed (the run-start path); `toolsDropped` in the
event; the tests C's plan names for "the shrink rule at A's boundary".

**N4 — Nessie: flags out, standards final.** After the rollout stages below.

Each lands green through its own pull request and merges on its checks. N2
depends on N1 (the engine) and D1/D2; N3 on N2 (the boundary) and on C's
`Run.activeToolIds`.

## Interactions

- **History lookup and recall** are unchanged and are the way back to what a
  compaction left out: the state block names `message_history` and
  `history_lookup`; recall's 4,000-token budget
  (`history-recall.ts:33`) is unaffected. A pruned message is still a row and
  still embedded.
- **The stepped window** is retired
  ([conversation-checkpoint.md → Retiring the stepped window](conversation-checkpoint.md#retiring-the-stepped-window)).
- **The completion judge** keeps its request after any compaction
  ([fast-compaction.md → The completion judge](fast-compaction.md#the-completion-judge)).
- **Memory consolidation** reads the run's conversation from rows
  (`worker/src/run/memory-candidate-extraction.ts:92`), not from the prefix,
  so it sees everything; unchanged.
- **Checkpoint notes** (budget stop, suspension) stay per-run affordances in
  block 5, and their generator renders the pruned transcript's last 24
  messages; unchanged.
- **Run budgets.** The note's inference stays metered into the run
  (`run-loop-lifecycle.ts:65-67`); Jev's goes to the installation ledger.
  More cache reads lower effective tokens
  (`docs/plans/2026-08-05-run-budgets-context-and-research-routing.md` §2a),
  so runs reach the 80% wind-down later — a real and intended effect. The
  forced compaction for output admission keeps its path
  (`agentic-loop.ts:349-383`) and now prunes first.
- **Crash resume** restores the pruned transcript and the attempt counters as
  today; `restoreRunCatalog` restores the set from the crash state, and C's
  seed is skipped, as C's plan says.
- **Ticket work** runs key their row by `scope = ticket_work`; **reply
  threads** by `root_message_id`; **conversations with an agent** are their
  own threads already (`Thread.agentId`, `schema.prisma:2812`).
- **Agent C's tool preloading** owns the sticky set: seeded before the first
  call, written at the terminal transition, shrunk only when this plan's
  conversation boundary calls C's rule; C's plan still says "A's stepped
  window boundary", which this boundary replaces
  ([target-layout.md → The tool set](target-layout.md#the-tool-set)).
- **Agent B's helper** is consumed as specified, with the six additions in
  [fast-compaction.md → Needs from the shared Jev helper](fast-compaction.md#needs-from-the-shared-jev-helper).

## Measurement and acceptance

All numbers come from rows that exist today plus the one new event; nothing
is estimated in the head.

| Metric | Source | How to read it locally | Now | Target |
| --- | --- | --- | --- | --- |
| Cache-read share, first call of a follow-up run | `token_ledger_events.cache_read_tokens / (input_tokens + cache_read_tokens)` (`schema.prisma:6959`; `local-usage.ts:139`) | run a 30-turn scripted conversation on the Kimi lane and on the Ledger OpenAI-compatible lane ([docs/testing/local-cto.md](../../testing/local-cto.md)); group by `run_id`, take each run's first `chat` row; Admin › Usage and limits shows the aggregate share | to be measured before D1 (expected: high between window advances, zero at each advance and after every `tool_catalog` load) | ≥ 80% on every follow-up run inside the provider's cache lifetime, on both lanes; no drop at the 20-message marks |
| Input tokens per turn | the same rows, `input_tokens + cache_read_tokens` per run's first call | the same script | grows to the window step, then falls | grows linearly to the trigger, then falls once to the target |
| Compaction latency and method | `run.context.compacted` events (`jevLatencyMs`, `noteLatencyMs`, `method`) | `SELECT` over `task_events` for the script's runs | one note per compaction, seconds | p50 ≤ 1.5 s at the conversation boundary; fallback share < 20% on the Ledger lane |
| Compaction cost | Jev rows under `systemComponent: 'context-compaction'`; note rows under the run | the ledger by component | the note's price | ≤ $0.01 per Jev compaction |
| Nothing a person said was dropped | the event's `dropped` by item kind; a unit assertion | `dropped` never counts a person turn | — | 0, always |

The mock LLM reports no cache tokens (`model-capabilities.ts:32-40`), so the
first two rows need a real provider. The baseline is measured before D1 lands
and recorded at the top of this chapter when it is.

## Rollout

1. **Baseline** on both lanes, as above.
2. **D1, D2, pin bump, N1 with `NESSIE_FAST_COMPACTION=shadow`** in
   production for a week: Jev's would-be decisions in the event, the note
   still doing the work.
3. **`NESSIE_FAST_COMPACTION=on`** once the shadow week shows no person turn
   would have been dropped (structurally impossible, asserted anyway) and a
   fallback share under 20%.
4. **N2 with `NESSIE_CONVERSATION_CONTEXT=checkpoint`** on the Ledger lane,
   `window` elsewhere for a week; then everywhere.
5. **N3.**
6. **N4:** flags removed; the standards say what is, not what could be.

Both flags are read from the environment once per run, the way
`NESSIE_DISCLOSURE_CONTAINMENT` is (`worker/src/run/execute/memory.ts:50-54`),
listed in `docs/deployment/configuration.md` beside `NESSIE_UTILITY_MODEL`,
and deleted in N4 — a rollout switch, not a permanent fallback.

## Tests

- **deep.agent, `node:test`:** groups never split; the pinned turn never
  folded; a dropped call's text kept; markers and source lists; the staged
  state fit under byte budgets with Czech and German text; reduction ratio.
- **Nessie unit, `worker/src/run/*.test.ts`:** the prefix order with the
  state block, and the anchor and key unchanged by it (extend
  `prompt.test.ts:531-547`); pruning through a scripted
  `DecisionModelClient` — a confident *no* drops, 0.89 keeps, a person turn
  survives a confident *no*, a timeout and an `unavailable` lane start the
  ladder at the note; the transcript boundary's event; the completion digest
  finding its request after pruning and after the note; the boundary's shrink
  call dropping an uncalled sticky operation and keeping a called one, and
  writing where the next run seeds; the fill arithmetic with the discovered
  window, the reserve and the ratio.
- **Nessie database, `worker/test/db/`:** the row written first-writer-wins
  from two writers; validity flipped by an edit, a delete and an inserted
  row; the run-start fallback; the end-of-run job keyed and idempotent under
  redelivery; disclosure — a turn derived from another private conversation
  never enters the decisions or the note, an admitted row stamps the same
  private sources the turns did, a contained run admits a compliant row, an
  autonomous viewer that fails the basis gets the raw window; ticket-work and
  reply-root keys separate; a room with two agents writes two rows.
- **Fixtures** as listed in [fast-compaction.md → Fixtures](fast-compaction.md#fixtures),
  in both suites.
- **Browser:** the `compacting` status line in the thought-process dialog is
  a UI change and is screenshotted headless on this worktree's admin port
  before N1 is called done; no new `test:e2e:*` suite.
- **Mock-LLM smoke** stays as it is; it proves the no-Jev ladder.

## Standards and documents that change

- `docs/standards/tech-and-run-budgets.md`: the window paragraph (`:70-87`)
  rewritten around the row and the trigger; the Jev gates bullet (`:260-289`)
  gains compaction with its 0.9 bar, its component and its shadow mode; the
  "Deep.Agent compaction" section (`:542-554`) names the pruning helpers; the
  per-model window rule names the discovered `maxInputTokens`, the reserve and
  the cap.
- `docs/standards/disclosure-boundaries.md`: one bullet for the row — covers
  only what the destination implies, empty basis by construction and proven,
  admission stamps the covered turns' sources, an autonomous viewer that fails
  it reads raw.
- `docs/standards/personal-assistant-tools.md`: C's plan owns the sticky-set
  paragraph; this plan adds one sentence naming the conversation boundary as
  the only shrink.
- `docs/deployment/configuration.md`: the two flags and the cap.
- `docs/plans/2026-09-27-history-lookup-and-cache-stable-context.md`: a line
  at the top — the stepped window and "drop, do not summarise" are superseded
  here; Part 1 stands.
- `AGENTS.md` → "Architecture": the run-budgets signpost already says
  "compaction"; it changes only if N2 changes the invariant's sentence, and
  then by one clause naming the conversation checkpoint.
- `deep.agent/docs/usage.md` → "Compact retained context": the pruning and
  question helpers, and that Nessie still owns the decision client.

## Risks

- **Jev over-prunes.** Bounded by 0.9, by never dropping a person's words, by
  the pinned request, and by the shadow week. If the shadow data shows
  confident wrong drops, the bar moves, not the rule.
- **A summary hides something the person expected the agent to remember.**
  Mitigated by the excerpt rule, the state block's pointer to
  `message_history` / `history_lookup`, and recall; the same limit the
  20-message window had, at a much larger size.
- **Ledger and Claude models.** If Ledger does not translate
  `prompt_cache_key` into Anthropic breakpoints, Claude behind Ledger gains
  nothing from the layout; only Kimi's lane and OpenAI-style prefix caching
  do. Open question 2; the per-lane measurement will say.
- **Very large windows.** Without the cap, a GPT-4.1 conversation could hold
  750,000 tokens and cost that on every miss; the 200,000 cap is a judgement
  (open question 1).
- **Estimate error.** `chars / 4` under-counts code, JSON and CJK; the
  calibration ratio narrows it after the first call, and the 0.85 factor and
  the reserve cover the first. A provider overflow still trims hard
  (`inference-retry.ts:44-56`).
- **Per-viewer variance** in rooms with restricted posts keeps breaking the
  prefix between two people's runs; not this plan's to fix.
- **Rooms with many agents** multiply compactions; Jev's cost is negligible,
  the note's is not — the fallback share is watched per room too.
- **The end-of-run job and a run-start compaction race** across replicas;
  first-writer-wins makes it a wasted call, not a wrong row.
- **Two copies of `context-window.ts`** drift; D1 and N1 change both in the
  same numbers, and the test in each pins them.
