# Target layout

What a run sends, in what order, and what is allowed to change it. This
chapter owns the cache-stable prompt layout and the compaction boundaries;
the checkpoint that makes it durable is in
[conversation-checkpoint.md](conversation-checkpoint.md) and the compaction
itself in [fast-compaction.md](fast-compaction.md).

## The usable window

One arithmetic, in `worker/src/run/context-window.ts`, mirrored in
deep.agent's copy:

| Symbol | Meaning | Value |
| --- | --- | --- |
| `W` | the model's context window | the capability snapshot's `maxInputTokens` when the connector discovered one (Kimi, `connectors/kimi.ts:107-116`), else `contextWindowForModel`'s table, else `DEFAULT_CONTEXT_WINDOW_TOKENS` 100,000 |
| `U` | usable after the estimate margin | `floor(W × 0.85)` — `CONTEXT_ESTIMATE_SAFETY_FACTOR` stays, because the first call of a run is always measured from `chars / 4` |
| `S` | tool schemas | the catalog snapshot's `schemaTokens` (`packages/runtime/src/tool-catalog.ts:160`; at most 6,000 for loaded operations, `:41`, of which C's preloads take at most half) plus the hot set |
| `R` | output reserve | `OUTPUT_RESERVE_TOKENS = min(16,384, floor(W × 0.08))` |
| `A` | available to the conversation and the run's transcript | `max(floor(U × 0.25), U − S − R)` |
| trigger | compaction fires when the conversation, or the transcript, passes this | `floor(A × 0.75)` — `CONTEXT_TRIGGER_FRACTION` |
| target | what a compaction brings it under | `floor(A × 0.5)` — `CONTEXT_TARGET_FRACTION` |
| cap | the most conversation ever accumulated, whatever `A` is | `NESSIE_CONTEXT_ACCUMULATION_CAP`, default 200,000 tokens (open question 1) |

Today's 0.8 and 0.6 (`context-window.ts:17-18`) become 0.75 and 0.5 for both
boundaries. The reserve is new: today output admission gives the answer only
what is left of `A` (`worker/src/run/output-admission.ts:33`, `:55-57`), so at
the old 80% trigger an answer could be squeezed to a fifth of `A`. `R` is
subtracted up front and the admission code is otherwise unchanged.

**Calibration.** Every call reports what the provider counted
(`inputTokens + cacheReadTokens + cacheWriteTokens`,
`packages/runtime/src/inference/types.ts:134`). After each call the run keeps
`ratio = measured / estimated` for that call, clamped to [0.5, 2], and scales
the next estimate by it. The ratio is written into the conversation checkpoint
(`token_ratio`) so the fill check at the next run's start is calibrated too.
The safety factor is not lowered: it covers the uncalibrated first call.

**Worked examples** (hot set taken as 4,000 tokens, loaded operations at the
6,000-token budget):

| Model | `W` | `U` | `S` | `R` | `A` | trigger | target |
| --- | --- | --- | --- | --- | --- | --- | --- |
| default / unknown | 100,000 | 85,000 | 10,000 | 8,000 | 67,000 | 50,250 | 33,500 |
| Kimi, DeepSeek, GPT-4o | 128,000 | 108,800 | 10,000 | 10,240 | 88,560 | 66,420 | 44,280 |
| Claude, o-series | 200,000 | 170,000 | 10,000 | 16,000 | 144,000 | 108,000 | 72,000 |
| GPT-5 | 400,000 | 340,000 | 10,000 | 16,384 | 313,616 | 200,000 (cap) | 100,000 |
| GPT-4.1 | 1,000,000 | 850,000 | 10,000 | 16,384 | 823,616 | 200,000 (cap) | 100,000 |

The table of windows itself (`context-window.ts:22-36`) is unchanged; a
discovered `maxInputTokens` wins over it. Kimi K2's advertised window is
larger than the table's 128,000, which is exactly what discovery is for.

**The conversation's fill is computed before anything is loaded**: one
aggregate over the rows after the cut — `count(*)`, `sum(length(content))`,
and the number of image attachments at 1,500 tokens each
(`worker/src/run/context-management.ts:18`) — divided by four and scaled by
the stored ratio. Loading is then bounded by the trigger.

## The prefix, in order

| # | Block | Provenance adapter | Changes when | Shared across |
| --- | --- | --- | --- | --- |
| 1 | The tools array: the hot set, the `tool_catalog` gateway, the conversation's sticky set, name-sorted | — | a `load` or `release` by the model; the shrink at a conversation boundary | runs and iterations |
| 2 | The anchor: persona, core documents, routing blocks, as one `system` message (`prompt.ts:209-249`) | `prompt_system` | the agent is edited or renamed; a deploy changes a block | runs |
| 3 | The conversation state block — present only once a checkpoint exists: one user-tier message saying how many earlier messages were left out or shortened and how to read them, followed by the fenced note when the generative fallback wrote one | `compaction` | each compaction | runs |
| 4 | The retained conversation: kept turns verbatim, excerpted turns marked, in order; then every message after the cut, appended as it arrives | `conversation` | never rewritten between compactions; only grows | runs |
| 5 | The run's own block: recalled memory, checkpoint notes, the approval instruction, the email conversation, the clock rounded to the hour, machine reach, the reply plan (`prompt.ts:274-333`) | `memory`, `admitted_checkpoint`, `prompt_system`, `conversation` | every run | the run's iterations |
| 6 | The delivery fact and the current turn (`prompt.ts:335-345`) | `prompt_system`, `conversation` / `direct_prompt` | every run | the run's iterations |
| 7 | The run's transcript: assistant turns, tool results, tool images | `assistant_output`, `tool_result`, `tool_images` | every iteration appends | the run's iterations |

Blocks 1–4 are the cross-run prefix. Between two runs of the same agent in
the same conversation they are byte-identical plus what was said since, and
they change only at a compaction boundary, a tool load, or an edit of the
agent. Blocks 5–7 are the run's, as today.

Two consequences worth stating:

- **The Anthropic-style breakpoints need no change.** The middle breakpoint
  sits on the last block before the first later `system` entry
  (`connectors/kimi-messages.ts:62-69`), which is still the end of block 4:
  block 3 is a `user` turn and block 5 opens with `system` memory
  (`prompt.ts:274-278`).
- **The cache key still hashes the anchor and the tool names**
  (`prompt-cache.ts:11-23`). A load changes the key exactly when it changes
  the prefix, which is consistent; nothing else in the key moves.

## Compaction boundaries

There are two, and only two, moments a prefix is rewritten:

1. **The conversation boundary**, when the conversation's fill passes the
   trigger. Normally at the end of the run that pushed it over, in a keyed
   job, so the next run opens on the new prefix at once; otherwise at the next
   run's start, before its first call
   ([conversation-checkpoint.md → When it is written](conversation-checkpoint.md#when-it-is-written)).
2. **The transcript boundary**, when the run's own transcript passes the
   trigger, between iterations in `maintainContext`
   (`worker/src/run/agentic-loop.ts:253-279`), and the forced case when output
   admission needs room (`:349-383`). Unchanged in where it runs; changed in
   what it does first ([fast-compaction.md](fast-compaction.md)).

The conversation part of the prompt never changes during a run, so the
transcript boundary rebuilds only block 7 plus whatever the elder slice
reaches into — and with a 0.5 target on a conversation that opened at most at
0.5, a transcript boundary ordinarily folds only the run's own tool groups.

## The tool set

**Today.** The active set starts empty on every run (`tool-catalog.ts:110`;
`tool-catalog-adapter.ts:175-180`), is restored only across a crash resume
(`:184-189`), grows on `load` and shrinks on `release` at once
(`tool-catalog.ts:298-333`), all inside a 24,000-byte / 6,000-token budget
(`:40-41`) whose refusal advises releasing (`:349-360`). The shared assumption
— once loaded, a tool stays loaded for the rest of the conversation, and the
set shrinks only at a compaction boundary — is therefore **not what the code
does**, in both halves: the set does not outlive the run, and it shrinks the
moment the model says `release`.

**The rule from here on** is agent C's, adopted as written in
`docs/plans/2026-09-29-tool-preloading.md` → "Cache stability" (branch
`claude/plan-tool-preloading`, `482de3ed7`, not yet on `main`), with this
plan's boundary put in the place of the stepped window that plan still
names:

- **Rule 1 — the set is fixed before the first call.** C's preload seeds it
  at the last point before the first model call; after that only the model
  changes it, as today.
- **Rule 2 — the set is sticky across the conversation.** A run's final
  active ids are written on its row (`Run.activeToolIds`, C's migration) in
  the terminal transition that writes `run.timing`, and the next run of the
  same conversation seeds from them first. Two runs whose picks agree send
  byte-identical tool arrays, and `buildPromptCacheKey` hashes identical
  names. The conversation checkpoint carries no tool column of its own; the
  run row is the one store.
- **Rule 3 — the set shrinks only at this plan's conversation boundary.**
  Between boundaries it only grows, by a `load`. At a boundary the sticky
  set loses every operation with no `ToolCall` row in this conversation since
  the previous boundary — since the previous checkpoint's `created_at`, or
  since the conversation began when there is none — and then, while the set
  alone would still exceed C's half budget, the least recently called go
  first. Structural facts only, no Jev.
- **Rule 4 — order is stable by construction**: `snapshot()` sorts the ids
  (`tool-catalog.ts:151-154`).
- **A `release`** takes effect at once and leaves the sticky set, as C says
  and as today; it is rare, and Rule 3 removes what goes unused anyway. This
  plan does not defer it.
- **Hot set and gateway are never candidates.** Their schemas are inline in
  every run (the September plan's rule for `message_history` and
  `history_lookup`).

**The hook C's shrink rule attaches to.** The conversation boundary calls
`shrinkStickyToolSet({ threadId, rootMessageId, agentId, sinceCreatedAt,
halfBudget })` — C's function, A's call site — and writes the result where
Rule 2 reads it: the end-of-run job updates `Run.activeToolIds` on the run it
was enqueued for, which is terminal by then and is the row the next run seeds
from; the run-start path applies the shrink to the seed before the first
call, and the run's terminal transition persists it as usual. The
`run.context.compacted` event ([fast-compaction.md → Pinned decisions](fast-compaction.md#pinned-decisions))
counts what the shrink dropped as `toolsDropped`. The transcript boundary
does not shrink the sticky set: within a run the set is the model's.

**A `load` still costs one prefix miss**, in the run that makes it. Under
Rule 2 the next run inherits the operation, so the miss is paid once per
conversation rather than once per run, which is the gain.

## Connectors and lanes

| Lane (`inference-provider.ts:57-75`) | Caching | Change |
| --- | --- | --- |
| `kimi` (Messages protocol) | three `cache_control` breakpoints when a key is present (`kimi.ts:201-203`, `kimi-messages.ts:85-97`) | none |
| `openai`, `openai-compatible` (Ledger, most production models), `deepseek` | provider prefix caching plus `prompt_cache_key` (`openai.ts:127-129`) | none; whether Ledger adds Anthropic breakpoints for Claude models is open question 2 |
| `codex-subscription` | the provider's; `cached_tokens` reported (`codex-responses-protocol.ts:133-134`) | none |
| local models | no cache reporting | none; the layout costs nothing |

The measurement in [delivery.md](delivery.md) is per lane, because the gain
is.
