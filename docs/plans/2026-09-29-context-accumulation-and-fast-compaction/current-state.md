# Current state, verified

Every line reference is against Nessie `origin/main` at `09bc94e7f` and
deep.agent `origin/main` at `1fd3d43` unless it says otherwise.

## What a run sees

**Across runs.** Every message a person sends starts a new run, and a run's
prompt is built from database rows: `prepareRunExecution` loads the
conversation (`worker/src/run/execute/run-setup.ts:299-310`) and hands it to
`buildModelPrompt` (`run-setup.ts:439`). Messages that arrive while the agent
is busy are folded into one follow-up run (`packages/db/src/thread-serialization.ts:383-445`,
`batchMessageIds` at `:434`). The conversation is the thread's `Message` rows
minus `system` ones, scoped to the reply root when the run answers in a reply
thread (`worker/src/run/execute/prompt.ts:434-441`), newest first, cut to
`conversationWindowSize(total)` (`prompt.ts:444-468`): the whole conversation
up to 20 messages, then 20 to 39, the first message moving 20 at a time
(`worker/src/run/execute/conversation-window.ts:17-26`). What falls out is
**dropped**; nothing summarises it. Its spec is
[2026-09-27-history-lookup-and-cache-stable-context.md](../2026-09-27-history-lookup-and-cache-stable-context.md)
→ "Drop at an advance, do not summarise".

The ways back to older messages: the `message_history` and `message_search`
tools, or a `history_lookup` sub-agent that reads them under
`HISTORY_LOOKUP_BUDGET` (`worker/src/run/history-lookup.ts:25`,
`worker/src/run/run-budget.ts:122`), and recall, which admits at most
`RETRIEVED_CONTEXT_TOKEN_BUDGET` = 4,000 tokens of passages
(`worker/src/run/execute/history-recall.ts:33`), scoped to the conversation
thread when the thread is a conversation with the agent (`:306-332`).

**Within a run.** The transcript starts as the prompt and grows with every
assistant turn and tool result. Only a `Message` row survives the run — the
agent's posted reply. Tool results, the run's reasoning and its intermediate
turns live in the crash checkpoint until the run ends
(`worker/src/run/execute/crash-checkpoint.ts`, capped at 4 MB, `:36`).

**A stored turn as the model sees it.** A person's message is a `user` turn
with its images; the agent's own replies are unprefixed `assistant` turns;
another agent's replies are `assistant` turns prefixed with that agent's name
(`prompt.ts:107-131`). A turn the viewer may not read is replaced by a fixed
placeholder (`prompt.ts:473-476`, `:534-541`), and a run no person is live in
also withholds a turn whose lineage would restrict its reply
(`prompt.ts:489-500`; `readsRoomHistoryAsRoom`,
`worker/src/run/execute/memory.ts:214-219`).

## What is cached, and what breaks the prefix

**The order.** Since 2026-09-27 the prompt is: the stable anchor as one
`system` message (`prompt.ts:209-249`); the conversation; then everything that
is this run's alone — recalled memory, checkpoint notes, the approval
instruction, the email conversation (`prompt.ts:274-300`), the clock rounded
down to the hour (`:303-317`), machine reach and the reply plan (`:319-333`) —
then the delivery fact and the current turn, which is held back from the
conversation to close the prompt (`:268-271`, `:335-340`). Pinned by
`prompt.test.ts:531` ("the stable anchor and prompt cache key are identical
across runs an hour apart"), `:547` and `:630`.

**The key.** `buildPromptCacheKey` hashes the model, the sorted tool names and
the first message only (`packages/runtime/src/inference/prompt-cache.ts:11-23`),
computed per stage from the base messages and the tools
(`worker/src/run/inference-stage.ts:238-242`). Utility calls get a default key
from their leading system message (`packages/runtime/src/model.ts:220-231`).

**Per lane.** The worker knows five lanes: `openai`, `openai-compatible`,
`kimi`, `deepseek` and `codex-subscription`
(`worker/src/run/inference-provider.ts:57-75`).

- The OpenAI-style connector sends the key as `prompt_cache_key`
  (`packages/runtime/src/inference/connectors/openai.ts:127-129`) and relies
  on the provider's prefix caching. Everything routed through Ledger, Claude
  models included, goes this way. Whether Ledger turns that into Anthropic
  `cache_control` breakpoints is not visible from this repository — open
  question 2 in [overview.md](overview.md).
- The Kimi Messages lane sends three `cache_control` breakpoints when a key is
  present (`connectors/kimi.ts:201-203`, `:266-268`): the first system block,
  the last block before the first later `system` entry — the end of the
  conversation a run opens with — and the final message
  (`connectors/kimi-messages.ts:39-43`, `:62-69`, `:85-97`). deep.agent's
  extracted copy pins the system breakpoint
  (`extracted/packages/runtime/test/anthropic-cache.test.ts:17-24`).

**What breaks the prefix today**, in order of how often:

1. **A `tool_catalog` load or release.** The tools array is part of every
   provider's cached prefix, and the key hashes the tool names
   (`prompt-cache.ts:18`), so a load mid-run changes both. A run's active set
   starts empty (`packages/runtime/src/tool-catalog.ts:110`; a new catalog per
   run, `worker/src/run/tool-catalog-adapter.ts:175-180`) and is restored only
   on a crash resume (`:184-189`). The snapshot is re-read at every iteration
   (`worker/src/run/agentic-loop.ts:328-330`) and passed to the call (`:417`),
   so the first load of every run is a full miss, and so is every later one.
   `release` shrinks the set at once (`tool-catalog.ts:321-328`).
2. **The window advance**, every 20 messages, by design.
3. **An in-run compaction.** The rebuilt transcript replaces the whole array
   (`agentic-loop.ts:276-278`), so the next call misses.
4. **A withheld turn** renders differently for different viewers
   (`prompt.ts:534-541`), so two people's runs in a room with a restricted post
   do not share a prefix. Unchanged by this plan.
5. **Provider cache lifetime**: minutes to an hour, as the September plan
   says; a daily schedule never hits.

Within a run, between two ordinary iterations, the transcript only grows, so
every call after the first hits the cache up to the previous call's end.

## What compaction costs today

**Thresholds.** The window per model is a prefix-matched table with a 100k
default (`worker/src/run/context-window.ts:11`, `:22-36`), times a 0.85 safety
factor because tokens are `chars / 4` (`:15`; `worker/src/run/context-management.ts:5-6`,
images at a flat 1,500 or 2,300 tokens, `:18-25`). Available tokens are that
minus the tool schemas, floored at a quarter of the window (`:65`); compaction
triggers at 80% of available and targets 60% (`:17-18`, `:68-69`); at least two
iterations pass between attempts and at most six run per run (`:75-76`,
`agentic-loop.ts:93-96`, `:261-267`). Output admission can force one earlier
when the answer reserve makes the transcript unsafe
(`worker/src/run/output-admission.ts:14-58`; `agentic-loop.ts:349-383`).

**The call.** `maintainContext` (`agentic-loop.ts:253-279`) checkpoints, then
calls `compactContext`, which the run lifecycle wires to
`runContextCompaction` with one silent utility-model call whose invocations
are pushed into the run's sink (`worker/src/run/execute/run-loop-lifecycle.ts:58-72`).
The utility model is `NESSIE_UTILITY_MODEL` only when it resolves through the
run's own provider route, else the run's model
(`worker/src/run/execute/utility-model.ts:14-39`). Nessie's wrapper subtracts
the shown tool images from the target and drops orphaned image turns
(`worker/src/run/context-compaction.ts:59-71`); the helper itself is
`@deep/agent`'s, the only thing Nessie imports from that package
(`context-compaction.ts:1-11`).

**The helper** (`deep.agent/packages/agent/src/context-compaction.ts`): it
groups the transcript so an assistant tool-call turn keeps its results
(`context-management.ts:33-61`), keeps the newest groups that fit the target
less a 1,200-token note reserve (`:39`, `:74-122`), renders the elder groups
with tool results cut to 2,000 characters and their URLs listed in full
(`:41`, `:205-229`), asks for a two-section note — State and Sources, URLs
verbatim (`:231-263`) — and rebuilds `[system…, fenced note as a user turn,
tail]` (`:275-285`, `:292-317`). A missing or empty note returns `null`
(`:324-331`), and the loop then trims by dropping whole groups from the oldest
(`context-management.ts:63-94`; Nessie's own copy in
`worker/src/run/context-management.ts`). A provider overflow trims hard
without another model call (`worker/src/run/inference-retry.ts:44-56`;
deep.agent's `inference-retry.ts:29-43` retries compaction twice, then trims
to 60%).

**What it costs.** One generative call over up to the whole elder slice —
tens of thousands of input tokens — at the utility model's price and latency
(seconds to tens of seconds), plus the full-prefix miss on the next call. The
note is derived text under a fence, in the user tier.

**What it breaks.** The Jev completion judge needs the newest turn the person
wrote (`packages/runtime/src/run-decisions.ts:57-73`; the predicate is the
`conversation` or `direct_prompt` adapter, `worker/src/run/follow-up-review.ts:50-52`).
When compaction folds that turn into the note, `completionDigest` returns
`null` and every later answer in the run pays the generative review
(`run-decisions.ts:61-62`).

## How cache reads are measured today

Every connector reports cache reads in its own vocabulary and the runtime
normalises them: OpenAI's `cached_tokens` is a subset of `prompt_tokens`
(`connectors/openai-chat-protocol.ts:138-144`), Anthropic's
`cache_read_input_tokens` is separate from `input_tokens`, and Kimi's
`cached_tokens` is a subset (`connectors/kimi-anthropic-protocol.ts:89-102`;
pinned by deep.agent's `extracted/packages/runtime/test/usage-cache.test.ts`),
the Codex Responses lane `cached_tokens` (`connectors/codex-responses-protocol.ts:133-134`).
The base capability snapshot claims no cache reporting until a connector says
otherwise (`connectors/model-capabilities.ts:32-40`), which is what the mock
LLM inherits — it reports none.

The ledger writes `cacheReadTokens` and `cacheWriteTokens` per invocation
(`packages/runtime/src/ledger.ts:308-314`) into `token_ledger_events`
(`api/prisma/schema.prisma:6928`, `:6959`), priced at
`cacheReadPerMillion` when the profile has one (`ledger-pricing.ts:114-116`).
`GET /api/ledger/usage` sums them (`api/src/services/local-usage.ts:139`) and
Admin › Usage and limits shows the share read from the cache
(`admin/src/components/features/usage/LocalUsageSection.tsx:161-165`;
`cacheReadShare` = reads / (input + reads), `usage-format.ts:29-34`). The run
budget meters a cache read at its price ratio
(`docs/plans/2026-08-05-run-budgets-context-and-research-routing.md` §2a;
`worker/src/run/run-budget.ts:194`). `run.timing` carries no token data
(`worker/src/run/execute/run-timing.ts`), and no event records a compaction.

## Smaller findings on the way

- **A deleted message is an empty turn.** `loadConversation` does not filter
  `deletedAt` (`prompt.ts:434-441`); a delete blanks the content and keeps the
  row (`api/src/services/message-edit.ts:125-130`), so the window carries an
  empty `user` or `assistant` turn. The compactor in this plan skips them.
- **The estimate is never calibrated.** Every call returns measured
  `inputTokens` and `cacheReadTokens` (`packages/runtime/src/inference/types.ts:134`),
  but the loop measures the transcript with `chars / 4` only.
- **Kimi's `context_length` is discovered and unused by runs.** The connector
  puts it on the snapshot as `maxInputTokens` (`connectors/kimi.ts:107-116`);
  the Task Set processor reads it (`worker/src/task-sets/processor.ts:203-204`),
  the run's context plan does not (`context-window.ts:38-47`).
- **`context-window.ts` exists twice**, in Nessie and deep.agent, with the
  same constants (deep.agent `context-window.ts:13-16`, `:70-71`). Nessie runs
  its own loop (`worker/src/run/agentic-loop.ts`); deep.agent's runner is not
  adopted (`deep.agent/docs/usage.md` → "Compact retained context";
  `README.md:13`).

## The fast-jev-compaction plugin

Found: `tamaratran/fast-jev-compaction` on GitHub (a Claude Code plugin and an
npm package; many forks, about 4,200 stars), and write-ups on explainx.ai and
aicoder.com. Its README, as read on 2026-09-29:

- It never rewrites text. User and assistant text stays verbatim and in order;
  only tool calls and tool results are candidates.
- Tool calls are paired with results by `tool_use_id`. Calls in the first
  message and in the newest `preserveRecentMessages` (default 6) messages are
  protected.
- The state sent to Jev is the whole conversation with each tool result
  replaced by a note such as `ok, 4213 chars (omitted)`; inputs and text stay.
  If the state exceeds `maxStateTokens` (default 25,000) it is fitted in
  staged passes: tool inputs cut to 1,000, then 200, then 60 characters; long
  texts abridged, oldest first; old messages collapsed with omission notes;
  tool calls reduced to one-liners.
- Per unprotected tool call, Jev answers two questions: should the **call**
  remain, and should the **result** stay verbatim. With `keepThreshold`
  (default 0.5): result score at or above it keeps both; call score at or
  above it keeps the call and truncates the result to `truncateHeadChars`
  (default 300) plus a note; both below deletes both.
- Questions are split across requests with the state repeated in each, under
  `maxRequestTokens` (default 30,000); requests run concurrently.
- When the reduction is below about 25%, or Jev fails, it falls back to Claude
  Code's built-in summary.
- The hook is Claude Code's `session.compact` function hook
  (`CLAUDE_CODE_ENABLE_FUNCTION_HOOKS`); tokens are estimated from characters.
- Its own caveats: a probability is not a proof, and the tool-call history
  leaves the machine for a third-party API.

Nessie's constraints differ in three ways, which the design in
[fast-compaction.md](fast-compaction.md) follows: our drop threshold is 0.9,
not 0.5, because a wrong drop loses context the person paid for; our items
across runs are messages, which have no tool calls; and our client caps a
question with its state at 24,000 bytes and a request at 48,000
(`packages/runtime/src/decision-model.ts:50-55`), so the state cannot be the
whole conversation.

## Parallel work

`git log origin/main --since=14.days -- worker/src/run packages/runtime/src docs/plans`
shows nothing in the compaction, window or prompt files since the 2026-09-27
change (`716a37f24`, "open each run with the conversation the last one opened
with"). The run area's recent commits are DeepCRM routing (`5412e3362`),
`tool_catalog` group loads (`de623a788`), disclosure lanes (`dbd67f612`,
`693874aa9`) and the Meta channels feature (`133da7825`). `gh pr list` shows
no open pull requests. deep.agent moved seven commits past the pin: learning
proposals and sealed skill artifacts, nothing in compaction. The two plans
written beside this one — the shared Jev helper and skills (agent B) and tool
preloading (agent C, `docs/plans/2026-09-29-tool-preloading.md`, branch
`claude/plan-tool-preloading` at `482de3ed7`) — are taken as given where they
touch this one; C's four cache-stability rules are adopted whole
([target-layout.md → The tool set](target-layout.md#the-tool-set),
[fast-compaction.md → Needs from the shared Jev helper](fast-compaction.md#needs-from-the-shared-jev-helper)).
C's finding on the tool set matches the one above: the assumption was not
true today.
