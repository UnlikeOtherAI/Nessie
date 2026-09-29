# Current state, verified

Every line reference is against Nessie `75449fec2` (the tree this plan was
written on; the code is that of `origin/main` at `09bc94e7f`), deep.agent
`origin/main` at `1fd3d43`, and Ledger `origin/main` at `399e51c`. Nessie pins
deep.agent at `9a746c62` (`worker/package.json:30`), seven commits behind:
learning proposals and sealed skill artifacts, nothing in compaction.

## What a run sees

**Across runs.** A person's message starts a run; `prepareRunExecution`
(`worker/src/run/execute/run-setup.ts:84-504`) loads the conversation
(`:299-310`) and hands it to `buildModelPrompt` (`:439`). The conversation is
the thread's `Message` rows minus `system` ones, scoped to the reply root when
the run answers in a reply thread and by `ticketWorkConversationWhere` for
ticket work (`worker/src/run/execute/prompt.ts:434-441`, `run-setup.ts:305`),
newest first, cut to `conversationWindowSize(total)` (`prompt.ts:444-468`):
whole up to 20 messages, then 20 to 39, the first message moving 20 at a time
(`worker/src/run/execute/conversation-window.ts:17-25`). What falls out is
**dropped**, never summarised
([2026-09-27 plan](../2026-09-27-history-lookup-and-cache-stable-context.md)
→ "Decisions taken", `:124-128`). Older messages are reachable through
`message_history`, `message_search`, a `history_lookup` sub-agent
(`worker/src/run/history-lookup.ts`, budget at `run-budget.ts:122`) and recall,
which admits at most 4,000 tokens (`worker/src/run/execute/history-recall.ts:33`).

`loadConversation` has no `deletedAt` predicate; a delete blanks `content` and
sets `deletedAt` (`api/src/services/message-edit.ts:129`), so a deleted
message is an empty turn that still counts toward the window.

**Within a run.** The transcript is the prompt plus every assistant turn and
tool result. Only the posted reply survives as a `Message`; tool calls and
results live in the crash checkpoint (`worker/src/run/execute/crash-checkpoint.ts:36`,
4,000,000 characters) and as `ToolCall` rows holding a redacted input summary
and an output preview (`worker/src/run/execute/run-loop-lifecycle.ts:131-159`,
`api/prisma/schema.prisma:6148-6176`).

**A stored turn as the model sees it.** A person's message is a `user` turn
with its images; the acting agent's replies are unprefixed `assistant` turns;
another agent's replies are prefixed with that agent's live name
(`prompt.ts:107-131`, the name joined at `:456-459`). A turn the viewer may not
read is a fixed placeholder (`prompt.ts:476`, `:534-541`); a run no person is
live in also withholds a turn whose lineage would restrict its reply
(`:492-500`; `readsRoomHistoryAsRoom`, `worker/src/run/execute/memory.ts:214-219`).

## The prefix and what breaks it

**Order** (`prompt.ts:209-347`): the stable anchor as one `system` message
(`:209-249`); the conversation (`:257-272`); memory (`:274-279`), checkpoint
notes (`:282-287`), the approval instruction, the email conversation, the clock
rounded to the hour (`:303-317`), machine reach and the reply plan (`:322-333`);
the delivery fact and the current turn (`:337-340`). Pinned by
`prompt.test.ts:531`, `:547`, `:630`.

**Key.** `buildPromptCacheKey` hashes the model, the sorted tool names and the
first message (`packages/runtime/src/inference/prompt-cache.ts:11-23`), per
stage (`worker/src/run/inference-stage.ts:238-242`).

**What breaks the prefix, most often first:**

1. **A `tool_catalog` load or release.** Tools precede the system prompt in
   every provider's cache order and the key hashes their names. The active set
   starts empty on every run (`packages/runtime/src/tool-catalog.ts:110`, a new
   catalog per run at `worker/src/run/tool-catalog-adapter.ts:175-180`),
   restored only across a crash resume (`:184-189`); every `load` is a full
   miss and `release` shrinks the set at once (`tool-catalog.ts:321-328`).
2. **The window advance**, every 20 messages.
3. **An in-run compaction** replaces the whole array (`worker/src/run/agentic-loop.ts:276-278`).
4. **A seventh image.** `MAX_IMAGES_PER_PROMPT = 6`
   (`worker/src/run/message-attachments.ts:51`) is spent newest first
   (`:182-189`, `:340-349`), so a new image removes the bytes of the oldest
   image turn still in the window.
5. **A withheld turn** renders per viewer (`prompt.ts:534-541`).
6. **Provider cache lifetime**, minutes to an hour.

## Lanes and cache markers

Five lanes (`worker/src/run/inference-provider.ts:57-75`): `openai`,
`openai-compatible`, `kimi`, `deepseek`, `codex-subscription`.

| Lane | Marker sent | Cache reporting |
| --- | --- | --- |
| `kimi` (Anthropic Messages shape) | three `cache_control` breakpoints when a key is present: the first system block, the last block before the first later `system` entry, the final message (`packages/runtime/src/inference/connectors/kimi-messages.ts:62-69`, `:85-97`; enabled at `kimi.ts:201-203`) | `cached_tokens` as a subset (`kimi-anthropic-protocol.ts:89-102`) |
| `openai`, `openai-compatible`, `deepseek` (Chat Completions shape) | `prompt_cache_key` (`openai.ts:129`) | `cached_tokens` subset (`openai-chat-protocol.ts:138-144`) |
| `codex-subscription` (Responses shape) | none (`codex.ts:59-91`, `store: false` at `:86`) | `cached_tokens` (`codex-responses-protocol.ts:133-134`) |
| local models | none | none (`model-capabilities.ts:32-40`) |

**Ledger never adds cache markers.** It passes bodies through and records
what the provider reports (`ledger/api/src/services/provider-usage.ts:58`,
`:103-104`). It exposes both shapes: `/v1/chat/completions` and
`/v1/messages`, and per purpose `/v1/purpose/:id/messages`
(`ledger/api/src/routes/purpose-gateway-routes.ts:350-355`,
`fusion-gateway.ts:36`), and the proxy `/v1/:serviceId/*`
(`proxy-gateway-routes.ts:608-609`), which is the route Nessie speaks. Nessie
reaches Ledger only through the Chat Completions shape, so a Claude model
behind Ledger carries no `cache_control` and caches nothing today — and,
since Ledger's Anthropic service lists Claude on `messages` alone
(`service-modules-inference.ts:27`) and the catalogue reader admits only
`chat/completions`, is not listed on the Models page or the picker at all.
(N3a corrected this: the lane, the request shape and the reader.)

Kimi's discovered `context_length` becomes `maxInputTokens`
(`kimi.ts:107-116`) but is skipped when routed through Ledger (`:70`) and read
only by the Task Set processor (`worker/src/task-sets/processor.ts:203-204`),
never by the run's context plan.

The ledger writes `cacheReadTokens` and `cacheWriteTokens` per invocation
(`packages/runtime/src/ledger.ts:308-314`; `schema.prisma:6959`);
Admin › Usage and limits shows the share
(`admin/src/components/features/usage/LocalUsageSection.tsx:161-165`).
`run.timing` carries no token data and no event records a compaction.

## Compaction and budgets today

- The window per model is a prefix table with a 100k default
  (`worker/src/run/context-window.ts:11`, `:22-36`) × 0.85 (`:15`); available
  = window − schemas, floored at a quarter (`:65`); trigger 0.8, target 0.6
  (`:17-18`); at least two iterations between attempts, at most six per run
  (`:75-76`). **The same file exists in deep.agent**
  (`packages/agent/src/context-window.ts:13-16`, `:60`).
- Output admission takes `availableTokens − transcriptTokens` as the answer's
  room (`worker/src/run/output-admission.ts:33`, `:55-57`); there is no output
  reserve, and one taken out of `availableTokens` would be counted twice.
- Tokens are `chars / 4` (`worker/src/run/context-management.ts:5-6`), images
  1,500 or 2,300 (`:18`, `:25`); the measured `inputTokens` and
  `cacheReadTokens` every call returns are never used to calibrate.
- `maintainContext` (`agentic-loop.ts:253-279`) calls the utility model once
  through Nessie's wrapper (`worker/src/run/context-compaction.ts:59-71`)
  around deep.agent's `compactContext` (`packages/agent/src/context-compaction.ts:292-317`):
  elder groups become a two-section note, the tail stays, the rebuild is
  `[system…, fenced note as a user turn, tail]` (`:275-285`). A null note
  falls to `trimConversationToFit` (`worker/src/run/context-management.ts:110-139`),
  which has no person-turn predicate, can drop the newest group when it alone
  exceeds the budget (`:131-136`), and hoists every `system` message ahead of
  the conversation (`:138`). Provider overflow trims the same way, twice at
  most (`worker/src/run/inference-retry.ts:44-56`).
- The Jev completion judge needs the newest person turn
  (`packages/runtime/src/run-decisions.ts:57-73`); a compaction that folds it
  into the note makes `completionDigest` null and every later answer pays the
  generative review.

## Jev today

`DecisionModelClient.evaluate({ state, questions, usage, timeoutMs })`
(`packages/runtime/src/decision-model.ts:24-36`), created by
`createLedgerDecisionClient` (`:96-156`; refuses a non-Ledger endpoint
`:103-105`; `POST …/vercel/evaluate`, model `typesafe-ai/jev`, `:112-118`). One
question type, `choice`, answered with a probability per option (`:11-21`).
Caps: 255 options, 24,000 UTF-8 bytes per question with the state, 48,000 per
request (`:52-55`) — **plain consts, not exported** — measured by
`serializeDecisionRequest` (`:60-79`), which throws `DecisionInputLimitError`
(`:38-48`). A reply must name offered options and sum to one within 0.02
(`:140-151`). About 370 ms and $0.00003 a call
(`docs/standards/channel-decision-policy.md:199-201`). `excerpt`
(`decision-questions.ts:16-17`) is a UTF-16 slice.

Seven callers, each with its own threshold, timeout, byte budget and fallback:
room engagement (`engagement-decisions.ts:23-26`, `:88-92`), channel policy
(`channel-decisions.ts:85-100`, no fallback by design,
`channel-decision-policy.md:59-61`), the one-on-one turn
(`one-on-one-decisions.ts:48-55`, `:131-202`; pinned on
`Message.channelDecision`, `worker/src/run/orchestrate-one-on-one.ts:256-268`),
completion, watch and prepared outcome (`run-decisions.ts:23-33`, `:135-229`),
and two memory gates (`packages/memory/src/extraction-gate.ts:23-26`,
`:65-151`). The in-run handle is `RunInference.decide`
(`worker/src/run/execute/run-inference.ts:322-324`), null on a
personal-subscription or local-model run (`:82-87`, `:123`). A builtin sees no
Jev handle (`worker/src/run/tool-types.ts:80-186`); the only client in reach
is the memory capture's, unattributed (`builtin-runtime-context.ts:68-72`).

## The tool catalog today

`createRunToolCatalog` builds one `ToolCatalog` per run from builtins, the
MCP toolset and executor descriptors (`tool-catalog-adapter.ts:130-181`). The
gateway carries one 600-character brief per capability
(`tool-catalog.ts:50-51`, `:135-142`); `load` takes at most 20 operation ids or
one group, refused as `schema_budget` over 24,000 bytes / 6,000 tokens
(`:40-41`, `:298-330`, `:343-370`). Dispatch refuses an operation not loaded
(`worker/src/run/execute/catalog-dispatch.ts:29-36`) and authorizes every call
as before — **loading grants nothing** (`:37-42`). DeepCRM's routing block
names its core ids and tells the model to `load` them
(`worker/src/run/execute/deepcrm-routing.ts:23-26`, `:44-48`): a hand-written
preload that still costs one round. Every other capability costs two rounds
(`open`, then `load`), each a full-prefix miss. Measured sizes: 181 builtins
in 19 categories; the gateway is 5,196 bytes; the median operation 566 bytes;
sensible opening sets (seven project tools, 3,611 bytes; four Designer verbs,
5,320 bytes) fit, whole capabilities mostly do not.

## Skills today

No `skill` model, route, builtin or `SKILL.md` reader exists. `docs/skills.md`
is an aspirational marketplace design; the 2026-08-31 learn-by-demonstration
plan's ban on "a separate skills artifact" was written against a *replayable*
artifact (`docs/done/2026-08-31-learn-by-demonstration.md:69-71`, `:105`) and
is retired (`:3-9`). deep.agent already ships a sealed, closed skill-artifact
contract — `promoteSkill`, `loadSkillArtifact`, `materializeSkillArtifact`,
`MaterializedSkillInstructions` (`packages/agent/src/skill-artifact.ts`,
`materialized-skill.ts:21-27`, `:106-121`) — and its docs put the registry in
the product (`deep.agent/docs/self-improving.md` → "Where the contract is
enforced"). The Agent Designer's catalogue is the precedent for prompt text
after the anchor (`worker/src/run/execute/run-job.ts:494-515`), and the
pinned core documents for pinning at admission
(`docs/standards/agent-documents.md:61-73`).

## Disclosure facts this plan rests on

- `agent:<id>` names the people who pass the live agent-visibility predicate
  (`docs/standards/disclosure-boundaries.md:97-98`;
  `packages/db/src/agent-visibility.ts:54-83`: bound to a channel the viewer
  is in, or owned).
- A destination implies its org, project, team and channel, its sole reader,
  and **its bound agents** (`impliedByDestination`,
  `packages/runtime/src/disclosure-reply-basis.ts:187-198`), loaded once at
  run start from live `AgentBinding` rows (`worker/src/run/execute/lifecycle.ts:465-469`,
  `:502`). An agent can be unbound (`packages/team-admin/src/agent-bindings.ts:214-251`;
  `DELETE /api/agents/:agentId/bindings/:channelId`).
- Basis rows are written in a message's birth transaction, and two edit paths
  add rows later (`worker/src/run/pa-tools/agent-messages.ts:187-207`,
  `agent-message.ts:391-442`), both bumping `editedAt`; nothing removes rows.
- `viewerSatisfiesBasis` passes an empty basis for everyone but a denied
  viewer (`packages/runtime/src/disclosure-predicate.ts:52-54`); a
  `RunCheckpoint` note is admitted against its stored basis alone
  (`worker/src/run/execute/checkpoint.ts:154-156`, `run-setup.ts:396-399`).
- `Message` has `editedAt` and `deletedAt` but no `updatedAt`
  (`schema.prisma:3319-3320`); `metadata` is written without `editedAt` by
  `worker/src/run/external-conversation-store.ts:58-61`; secret redaction sets
  `editedAt` (`api/src/services/agent-card-secret-placement.ts:401-410`).
- The thread run slot is per (agent, principal, thread)
  (`packages/db/src/thread-serialization.ts:141`), so a Personal Assistant
  acting for two presence owners can run twice in one thread.

## Parallel work

`origin/main` has nothing in the compaction, window, prompt, decision or
catalog files since `716a37f24` (2026-09-27); `gh pr list` is empty. The
unified catalog landed 2026-09-28 (`docs/done/2026-09-28-unified-tool-catalog.md`).
