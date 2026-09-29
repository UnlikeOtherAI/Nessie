# Fast compaction

One engine, two boundaries. Jev decides what stays; it writes nothing. The
utility model writes only when Jev's answer does not free enough, or is not
there.

## Two boundaries, one engine

| | Conversation boundary | Transcript boundary |
| --- | --- | --- |
| Items | `Message` rows before the tail | tool-call groups: an assistant tool-call turn, its results, and the tool-images turn that follows them (`worker/src/run/context-management.ts:72-80`; `tool-images.ts:46`) |
| Never a candidate | the newest person turn; the newest `TAIL_MIN` (6) messages; deleted rows; a turn the room may not read ([conversation-checkpoint.md → Disclosure](conversation-checkpoint.md#disclosure)) | the group of the current and the two previous iterations; every person turn; every assistant text turn without tool calls; the newest person turn, pinned |
| Decisions | a person's turn: `verbatim` or `excerpt`; an agent's turn: `verbatim`, `excerpt` or `drop` | `keep`; `truncate` (the result cut to 300 characters plus a note, the call kept); `drop` (the call and its result go; the turn's text, if any, stays as a plain assistant turn) |
| Runs in | the end-of-run job, or run setup ([conversation-checkpoint.md → When it is written](conversation-checkpoint.md#when-it-is-written)) | `maintainContext`, between iterations (`agentic-loop.ts:253-279`) |
| Writer of last resort | today's note over the elder slice | the same |

The plugin never touches text and only prunes tool calls; across runs Nessie
has no tool calls to prune, only what people and agents said, so the
conversation boundary needs the excerpt rule and the never-drop rule for a
person's words. Within a run it is the plugin's model with a higher bar.

## What Jev is asked

Two questions per item, batched through the shared helper's `checkEach`, with
one state per chunk. Both are phrased so that the confident answer we act on
is **no**:

- **`needed`** — "The agent will go on with this conversation. Does it still
  need to know that this happened — could anything it is asked next depend on
  it? Answer no only when it is clearly finished business: superseded by a
  later message, resolved, or noise."
- **`verbatim`** — "Does the agent need this item's exact wording — a number,
  a name, a path, a command, a URL, a decision, a constraint — rather than
  only knowing it happened?"

For a message the item text is its author kind, its time, and its content
excerpted to 400 characters with the `[excerpt]` marker
(`packages/runtime/src/decision-questions.ts:16-17`). For a tool group it is
the tool name, the arguments excerpted to 300 characters, and a result note in
the plugin's shape — `ok, 4,213 chars` plus the first 200 characters — never
the whole result. The sticky tool set is not judged by Jev: it shrinks by
agent C's structural rule at the conversation boundary
([target-layout.md → The tool set](target-layout.md#the-tool-set)).

**The state** each chunk carries, in JSON, is what the plugin calls the goal
and the index, sized to the client's caps
(`packages/runtime/src/decision-model.ts:50-55`):

- `goal`: the newest three person turns, each excerpted to 600 characters —
  the plugin's "last 3 user prompts";
- `agent`: name and role, excerpted as the one-on-one judge does
  (`packages/runtime/src/one-on-one-decisions.ts:162-163`);
- `index`: one line per item across the whole range — `#n author hh:mm
  first 80 chars` — collapsed from the oldest until the state is under
  12,000 bytes;
- `chunk`: which items this request judges.

A chunk holds at most 24 items (48 questions); with items under 1,000 bytes
that is under 36,000 bytes with the state, inside the 48,000-byte request cap
and the 24,000-byte question-plus-state cap. Chunks run in parallel, at most
six in flight. A 300-message range is 13 chunks, about three rounds of
370 ms.

## Thresholds and the confidence rule

- `PRUNE_DROP_MINIMUM` **0.9**: an agent turn or a tool group is dropped only
  when `needed` is a *no* at 0.9 or more.
- `PRUNE_EXCERPT_MINIMUM` **0.9**: a turn is excerpted, a result truncated,
  only when `verbatim` is a *no* at 0.9 or more.
- **A person's turn is never dropped**, whatever `needed` says — excerpted at
  most (open question 3).
- Anything unsure is kept verbatim. Doubt never loses data; this is the rule
  for every Jev gate that can lose something
  (`tech-and-run-budgets.md:260-289`, the 0.9 completion bar at
  `run-decisions.ts:23`).

Why 0.9 and not the plugin's 0.5: the plugin can re-run a tool it dropped;
a person's or an agent's earlier words cannot be re-derived by the model, and
a run pays for what it lost only when it answers wrongly.

## The ladder

1. **Jev prunes.** Apply the decisions. If the retained prefix is at or under
   the target, done — method `jev`, no generative call.
2. **The note folds what is left.** Otherwise `selectCompactionSlice`
   (`deep.agent/packages/agent/src/context-compaction.ts:74-122`) runs over
   the pruned list with the target: the elder groups become today's
   two-section note, the tail stays, and the latest person turn is pinned into
   the tail whatever the budget. Method `jev+note`. The note is cheaper than
   today's because it reads an already-pruned elder.
3. **The note failed** (empty or thrown, `:299-308`). Conversation boundary:
   keep the Jev result if it freed at least a quarter of what was over the
   target, above target and all — the next run tries again — else write no
   row and let the raw fallback window apply. Transcript boundary:
   `trimConversationToFit`, as today (`agentic-loop.ts:275`).

**When Jev is not there** — a lane without an evaluator (`run-inference.ts:123`),
a timeout (4,000 ms per chunk, `RUN_DECISION_TIMEOUT_MS`), an error, an input
over the caps — the ladder starts at step 2 over the unpruned list, which is
exactly today's behaviour. Nothing is ever dropped without a confident answer.
Exhausted credits surface, as every Jev caller surfaces them.

**Dropped items' URLs.** The note keeps every URL verbatim
(`context-compaction.ts:186-203`, `:265-268`). Pruning would lose the URLs of
a dropped tool result, so the transcript boundary appends a "Sources seen
(verbatim)" list — `collectSourceUrls` over the dropped and truncated results,
at most 40 — to the omission marker. The conversation boundary needs none:
a dropped message is a row, and `history_lookup` reaches it.

**Shadow mode.** Under `NESSIE_FAST_COMPACTION=shadow` Jev is asked and the
event below records what it would have dropped, excerpted and freed, but the
ladder starts at step 2 as if it had not answered. A week of that on the
Ledger lane is the acceptance test for turning it on.

## What the utility model still writes

- Step 2 and step 3 notes, over the pruned elder slice, with sources verbatim.
- Every compaction on a lane without Jev: personal subscriptions and local
  models, on the run's pinned utility or run model
  (`worker/src/run/execute/utility-model.ts:14-39`).
- A budget stop's checkpoint note (`worker/src/run/execute/run-stop.ts:53-76`),
  which is a person's handover affordance and is unchanged; after pruning it
  renders the last 24 kept transcript messages (`checkpoint-note.ts:9`).
- Never for anything Jev kept: a kept result, a kept turn, stays verbatim.

## The completion judge

Today a compaction can fold the newest person turn into the note, after which
`completionDigest` finds no request and every answer pays the generative
review (`run-decisions.ts:57-73`; `follow-up-review.ts:50-52`). Two fixes:
pruning never touches a person turn, and `selectCompactionSlice` takes a `pin`
predicate — the `conversation` / `direct_prompt` adapter — so the generative
fallback keeps that turn in the tail whatever the budget. The comment at
`run-decisions.ts:61-62` then describes only a crash resume.

## Latency and cost

| Boundary | Items | Jev calls | Wall time, target | Cost, target |
| --- | --- | --- | --- | --- |
| conversation, 300 messages | 300 | 13 chunks, 6 in flight | p50 ≤ 1.5 s, p95 ≤ 4 s | ≤ $0.01 (about 600 KB of input at $0.042 per M tokens) |
| transcript, 60 groups | 60 | 3 chunks | p50 ≤ 1 s | ≤ $0.003 |
| generative fallback (either) | the pruned elder | 0 | seconds to tens of seconds, as today | the utility model's price over the elder, roughly $0.02–0.10 on a 100k slice |

The acceptance number that matters is the **fallback share**: on the Ledger
lane after the shadow week, fewer than 20% of compactions should reach step
2. Jev's usage goes to the installation's ledger under
`systemComponent: 'context-compaction'`, not into the run's totals, as every
Jev gate's does (`tech-and-run-budgets.md:281-282`); the note's invocations go
into the run's sink as today (`run-loop-lifecycle.ts:65-67`), and the
end-of-run job's note is attributed to the run that triggered it.

## Pinned decisions

Every compaction, at either boundary, writes one `run.context.compacted`
`TaskEvent` on the run — the end-of-run job on the run whose completion
enqueued it:

```
{ boundary: 'conversation' | 'transcript', method: 'jev' | 'jev+note' | 'note' | 'trim',
  shadow: boolean, itemsJudged, kept, excerpted, dropped, toolsDropped,
  beforeTokens, afterTokens, jevChunks, jevLatencyMs, noteLatencyMs,
  choices: evaluatedChoices[] }
```

`choices` is the audit shape every Jev caller records
(`decision-questions.ts:28-37`), capped at 400 entries; `toolsDropped` counts
C's structural shrink at a conversation boundary. The conversation
boundary's decisions are the checkpoint row itself; the transcript boundary's
ride the crash checkpoint with `compactionAttempts`
(`agentic-loop.ts:128-130`). A person watching the run sees `compacting` as a
thought-process status — `ThinkingStatusSchema`
(`packages/schemas/src/realtime-sse.ts:183`) gains it beside
`checking_completion` — which is the doorway Rule zero asks for; the number
they read afterwards is the cache share on Admin › Usage and limits.

## Needs from the shared Jev helper

Designed against agent B's interface — `pickOne`, `checkEach`, `rank`, all
taking `{ decide, component, usage, timeoutMs }`, returning `unavailable` on a
lane without Jev, never throwing except on exhausted credits, excerpting with
the `[excerpt]` marker and emitting `evaluatedChoices`. Beyond it:

1. **`checkEach` must return each item's probabilities**, not only a
   thresholded yes/no: this caller acts on a confident *no* at 0.9 and keeps
   on everything else, and records both numbers in the event.
2. **A `maxInFlight` option** (default 6) for the parallel batches, so Ledger
   is not hit with thirteen requests at once.
3. **A per-call `state`** is enough — this caller chunks itself, one
   `checkEach` per chunk with its own state — but the helper must not repeat
   the items into the state or the byte arithmetic above breaks.
4. **An item over the caps comes back `unsure`, never a throw**, so one giant
   item keeps the rest of its chunk (items are pre-sized to 1,000 bytes here,
   so this is a guard).
5. **An evaluator built outside a run.** The end-of-run job has no
   `RunInference.decide`; it builds a `DecisionModelClient` from the stored
   actor context (`createLedgerDecisionClient`, `decision-model.ts:96-102`) and
   passes it as `decide`. The helper must not assume a run.

## Fixtures

Every fixture set for either boundary includes: Czech and German turns; slang
and misspellings ("pls chk teh nubmers agian and ping me"); an emoji-only
turn; a deleted (empty) row; an image-only message; a person turn that is the
latest request, which must survive every path; a superseded instruction
("actually make it blue, not red") whose earlier turn is excerpted and never
dropped; a tool group with a 30,000-character result and URLs past the
preview; a group whose result Jev keeps verbatim; a sticky operation with no
call since the previous boundary, dropped by C's rule and not by Jev. Each
fixture is run with a scripted
`DecisionModelClient` that answers by item id, and once with an evaluator
that times out, so the ladder's every rung is walked without Jev on the wire
— the mock-LLM harness has no Jev and proves only the fallback.
