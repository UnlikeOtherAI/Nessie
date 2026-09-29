# Prompt layout, budgets and cache markers

What a run sends, in what order, how much of it may be, and where the cache
markers go. This chapter is the one place the prefix order, the window
arithmetic, the image contract and the sticky tool set are specified. deep.agent
owns the arithmetic, the layout and the marker placement; Nessie's connectors
apply the markers per request shape (that repo's side is
`deep.agent/docs/context-caching.md`).

## The window: three budgets, one arithmetic

One implementation, deep.agent `context-window.ts`; Nessie's
`worker/src/run/context-window.ts` is deleted and the worker imports the
plan. `buildContextPlan` takes the window, the tool schemas, the output
reserve and the accumulation cap and returns three budgets, never one:

| Symbol | Meaning | Value |
| --- | --- | --- |
| `W` | the model's context window | the connector's discovered `maxInputTokens` when there is one, else the prefix table, else 100,000 |
| `U` | usable total after the estimate margin | `floor(W × 0.85)` — the margin stays because the first call of a run is measured from `chars / 4` |
| `R` | **output reserve** | `min(16,384, floor(W × 0.08))` |
| `I` | **input budget** | `U − R` |
| `S` | tool schemas in the request | the catalog snapshot's `schemaTokens` |
| `A` | **available to the conversation and the transcript** | `I − S`; when `S > 0.75 × I` the plan is refused with `ContextPlanError` — an impossible schema payload is a bug, not a case to floor over |
| `cap` | the most conversation ever accumulated | `NESSIE_CONTEXT_ACCUMULATION_CAP`, default 200,000 tokens |
| conversation trigger / target | the boundary between runs | `min(floor(A × 0.75), cap)` / `min(floor(A × 0.5), floor(cap / 2))` |
| transcript trigger / target | the boundary within a run, over the whole transcript (prefix included) | `floor(A × 0.75)` / `floor(A × 0.5)`, never capped |

`CONTEXT_TRIGGER_FRACTION` 0.75 and `CONTEXT_TARGET_FRACTION` 0.5 replace
today's 0.8 / 0.6 at both boundaries. `R` is a prompt-layout margin: it keeps
the answer's room out of the trigger arithmetic. Output admission
(`worker/src/run/output-admission.ts:33`) spends `R + max(0, A − transcript)`
and never subtracts `R` a second time; the double count the current line
would make is what the three budgets exist to prevent.

`maxInputTokens` means the provider's **input** limit where a connector
discovers one; the table values are total windows. Both are fed as `W`
because `R` is taken out of `U` either way and the reserve is the smaller
number; the difference is inside the 0.85 margin. Kimi's discovery is skipped
through Ledger (`kimi.ts:70`); the table applies there.

**Worked examples** (`S` = 10,000):

| `W` | `U` | `R` | `I` | `A` | conversation trigger / target | transcript trigger / target |
| --- | --- | --- | --- | --- | --- | --- |
| 100,000 | 85,000 | 8,000 | 77,000 | 67,000 | 50,250 / 33,500 | 50,250 / 33,500 |
| 128,000 | 108,800 | 10,240 | 98,560 | 88,560 | 66,420 / 44,280 | 66,420 / 44,280 |
| 200,000 | 170,000 | 16,000 | 154,000 | 144,000 | 108,000 / 72,000 | 108,000 / 72,000 |
| 400,000 | 340,000 | 16,384 | 323,616 | 313,616 | 200,000 / 100,000 (cap) | 235,212 / 156,808 |
| 1,000,000 | 850,000 | 16,384 | 833,616 | 823,616 | 200,000 / 100,000 (cap) | 617,712 / 411,808 |

**Calibration.** Every call reports `inputTokens + cacheReadTokens +
cacheWriteTokens` (`packages/runtime/src/inference/types.ts:134`). The run
keeps `ratio = measured / estimated` for its own model, clamped to [0.5, 2],
and scales the next estimate; the conversation checkpoint stores the ratio
with the model id it was measured on, and a run on another model ignores it.
Estimated and measured cover the same things: schemas, text and the admitted
images.

**Fill is measured, not guessed from rows.** The conversation's fill is
`estimate(retained decisions) + estimate(tail) + images admitted`, computed
by one aggregate over the rows the checkpoint keeps plus everything after the
cut; the prefix's own state block and note are counted as rendered. Loading
is bounded by the trigger: rows beyond it are left out and the state block
says so ([conversation-checkpoint.md → Without a valid row](conversation-checkpoint.md#without-a-valid-row)).

## The prefix, in order

| # | Block | Changes when | Shared across |
| --- | --- | --- | --- |
| 1 | The tools array: the hot set, the `tool_catalog` gateway, the run's active set, name-sorted (`tool-catalog.ts:151-154`) | a `load` or `release` by the model; the shrink at a conversation boundary | runs and iterations |
| 2 | The anchor: platform instructions, the agent's core documents, routing blocks, as one `system` message (`prompt.ts:209-249`) | the agent is edited; a deploy changes a block | runs |
| 3 | The skill block — present only when the run follows a skill: the materialized instructions as one `system` message, provenance `skill_instructions` | the skill's revision changes, or another skill is picked | runs of the same agent following the same skill |
| 4 | The conversation state block — present only once a checkpoint exists: one user-tier message saying how many earlier items were left out or shortened and how to reach them, then the fenced note when the fallback wrote one | each conversation compaction | runs |
| 5 | The retained conversation: kept turns verbatim, excerpted turns marked, carried tool work in place, in `(created_at, id)` order; then everything after the cut as it arrives | never rewritten between boundaries; only grows | runs |
| 6 | The run's own block: memory, checkpoint notes, the approval instruction, the email conversation, the clock rounded to the hour, machine reach, the reply plan, the preloaded capabilities line (`prompt.ts:274-333`) | every run | the run's iterations |
| 7 | The delivery fact and the current turn (`prompt.ts:337-340`) | every run | the run's iterations |
| 8 | The run's transcript: assistant turns, tool results, tool images | every iteration appends | the run's iterations |

Blocks 1–5 are the cross-run prefix; between two runs of one agent in one
conversation they are byte-identical plus what was said since. Block 3 sits
before the conversation because a skill is followed for the run and its text
must not move the conversation's bytes; it is the slot the Designer's
catalogue already uses (`run-job.ts:494-515`). The completion review's label
filter leaves `skill_instructions` out as it leaves persona configuration out
(`worker/src/run/follow-up-review.ts:52`, `:62`).

deep.agent's `prompt-layout.ts` holds the layout as ordered **segments** with
a stability class — `prefix` (blocks 1–5), `run` (6–7), `turn` (8) — and
derives from it the cache key and the breakpoint positions. Nessie's
`buildModelPrompt` builds the segments; the key and the positions are never
computed twice.

## Cache markers per request shape

A breakpoint sits at the end of the last `prefix` segment (after block 5)
and at the end of the last message; the anchor's own block is marked too, so
a run whose conversation changed still reads the anchor back. deep.agent
computes `{ cacheKey, breakpoints: [messageIndex…] }` from the layout; the
connector renders them in the shape it speaks:

| Request shape | Marker | Connector |
| --- | --- | --- |
| Anthropic Messages | `cache_control: { type: 'ephemeral' }` on the anchor's first system block, the last block of the prefix segment and the last block of the last message | the Messages connector, generalised from `kimi-messages.ts:85-97`: it takes the breakpoint indices from the request instead of finding the "first later system entry" |
| OpenAI Chat Completions | `prompt_cache_key` = the layout's key; content-part `cache_control` on the same blocks **when the route declares it honours them** (`ProviderCapabilitySnapshot.cacheMarkers: 'anthropic-blocks'`) | `openai.ts:129`, plus the block markers behind the capability |
| OpenAI Responses | `prompt_cache_key` | `codex.ts` gains the key; `store: false` stays |
| local | none | — |

`ProviderInvocationRequest` gains `cacheBreakpoints: number[]` beside
`promptCacheKey`; `buildPromptCacheKey` moves into deep.agent's layout
(`prompt-cache.ts:11-23` becomes a call into it) and keeps hashing the model,
the sorted tool names and the anchor, so a load changes the key exactly when
it changes the prefix.

*Built (N3b), three facts the plan left open:* the loop carries the layout's
breakpoints as **message identities** (`cacheMarkers`), not indexes, and
maps them to indexes on every call — so the Designer's catalogue block
inserted after the anchor, and a compaction that keeps a message in place,
move nothing, and a message the transcript no longer holds is simply not
marked; the connectors always mark the last message themselves, so the
layout's trailing breakpoint is not carried. The **discovered window**
reaches the loop through `onModelCapabilities`, reported by `executeStage`
once the first call's route is resolved, and the plan is rebuilt with it
from the second call on (the table serves the first). The **calibration
ratio** lives in the loop for the run's own calls until the conversation
checkpoint (N7) stores it; a crash resume starts again at one.

**Lanes.** The worker gains one lane, `anthropic-messages`: the Messages
connector pointed at Ledger's `/v1/:serviceId/messages`
(`ledger/api/src/routes/proxy-gateway-routes.ts:608-609`, the same proxy
route Kimi via Ledger takes; built N3a). A Claude model behind Ledger is
routed through it, so its request carries `cache_control` and Ledger records
`cache_read_input_tokens` (`provider-usage.ts:103-104`). The Kimi lane is
that connector with Kimi's base URL. `openai-compatible` stays for every
model that speaks Chat Completions. Which lane a model takes is the pair's
`requestShape` (`inference_models.request_shape`): a pair Ledger serves on
one shape takes it with nothing to decide, recorded on its row when it is
saved with; a pair served both ways is the owner's choice on the Models page
— one field, no per-model special case in code
([inference-model-availability.md → Request shape](../../standards/inference-model-availability.md#request-shape--how-runs-reach-a-pair)).

*Changed by the build:* the plan named the Purpose route
(`/v1/purpose/:id/messages`). A Purpose API pins its own model chain and
ignores the caller's `model`, and needs a per-deployment grant, so a per-pair
choice on the Models page could not address one; Ledger's proxy route honours
the pair, records the same usage, and is what Nessie already speaks. Ledger's
own Anthropic service lists Claude as `messages` only, so before this lane
Claude through Ledger was not merely uncached but unlisted.

## Images: a stable admission contract

Between boundaries the prefix only grows, images included. `MAX_IMAGES_PER_PROMPT`
(6) is applied **in conversation order over the retained prefix**: images are
admitted from the cut forward until the cap is reached; a later image-bearing
turn beyond the cap renders its inventory line and no bytes. A new image never
removes an older one. The cap is re-applied only at a conversation boundary,
where the compactor prefers newer images: an image-bearing turn beyond the cap
counted from the tail backwards is excerpted, and an excerpt carries no image.
Tool images in the transcript keep today's newest-first rule within block 8
(`message-attachments.ts` → `renderPromptImages`), which is the run's own.
The fill counts admitted images only.

*Built (N3a), two facts the plan left open:* admission is decided from the
attachment rows, not from what storage answers, so an image whose bytes cannot
be read keeps its slot and a picture that comes and goes never moves a later
turn's admission; and the run's tool images have a cap of their own (the same
six), because one shared budget spent newest first would let a screenshot
trim the conversation in front of it — the rewrite this contract exists to
prevent. Until N7 the "cut" is the stepped window's first message.

## The tool set

Four rules, one owner each. deep.agent's `tool-set.ts` holds the pure
functions (`seedToolSet`, `shrinkToolSet`); Nessie's `ToolCatalog` and the
run-preparation step call them.

- **Rule 1 — fixed before the first call.** Run preparation seeds the set at
  the last point before the first model call
  ([run-preparation.md](run-preparation.md)); after that only the model
  changes it, as today. Preloads are pinned for the run: a `release` of a
  preloaded operation is refused with the reason ("preloaded for this run;
  release what you loaded yourself"), so a preload never costs a second miss.
  A `release` of an operation the model loaded itself takes effect at once,
  as today (`tool-catalog.ts:321-328`): it is the one exception to "between
  boundaries the set only grows", rare, and stated here so the promise is
  exact.
- **Rule 2 — sticky across the conversation.** A run's final active ids are
  written on its row (`Run.activeToolIds`, in the terminal transition that
  writes `run.timing`). The next run in the same conversation key (thread,
  reply root, agent, scope — the checkpoint's key) restores that set **whole,
  within the full catalog budget**, before any preload is added; preloads
  fill only what is left up to the half budget. Two runs whose sets agree send
  byte-identical tool arrays and hash the same key. Preloaded-but-unused ids
  are in the final set, which is why the row, not `tool_calls`, is the store.
- **Rule 3 — shrinks only at the conversation boundary.** The first run after
  a new checkpoint applies `shrinkToolSet` to the restored set: an operation
  with no `ToolCall` in this conversation since the previous checkpoint's cut
  (or since the conversation began) is dropped, then, while the set alone
  still exceeds the half budget, the least recently called go first. The
  watermark is the previous cut, never the job's clock, so a call made before
  a delayed job committed still counts. The run knows a boundary passed
  because the checkpoint's `generation` is newer than the one recorded in the
  previous run's preparation record; the shrink therefore runs exactly once
  per boundary, at the seed point, and no job writes to a run row. Structural
  facts only; Jev never judges the set.
- **Rule 4 — stable order by construction.** `snapshot()` sorts the ids.

The hot set and the gateway are never candidates. A `load` still costs one
miss in the run that makes it; under Rule 2 the next run inherits it, so the
miss is paid once per conversation.

## Connectors and lanes: what changes

| Lane | Change |
| --- | --- |
| `anthropic-messages` (new; Claude via Ledger, Kimi) | markers from the request's breakpoints; `maxInputTokens` discovery kept for Kimi direct |
| `openai`, `openai-compatible`, `deepseek` | the key from the layout; block markers behind the route capability |
| `codex-subscription` | `prompt_cache_key` added |
| local | none; the layout costs nothing and is measured separately, because a larger uncached prefix is more prefill, not less |

The measurement in [delivery.md](delivery.md) is per lane and per inter-run
gap, because the gain is.
