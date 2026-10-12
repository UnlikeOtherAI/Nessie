> Historical September proposal, archived on 2026-10-12. This is not a delivery record or an implementation contract. The [rebased plan](../../plans/2026-09-29-prepared-runs/overview.md) records current ownership, remaining goals and delivery order.

# Compaction

One engine, two boundaries. Jev decides what stays; it writes nothing. The
utility model writes only when Jev's answer does not free enough, or is not
there. The engine and its decision interface live in deep.agent
(`context-pruning.ts`, `deep.agent/docs/context-caching.md` → "Compaction");
Nessie supplies the items, the decider, the pin and the note writer.

## Two boundaries, one engine

| | Conversation boundary | Transcript boundary |
| --- | --- | --- |
| Items | `Message` rows and carried tool-work groups before the tail ([conversation-checkpoint.md](conversation-checkpoint.md)) | tool-call groups: an assistant tool-call turn, its results, the tool-images turn after them (`worker/src/run/context-management.ts:72-80`) |
| Never a candidate | the newest person turn; the newest `TAIL_MIN` (6) items; deleted rows; a turn the room may not read | the groups of the current and the two previous iterations; every person turn; every assistant text turn without tool calls |
| Decisions | a person's turn: `verbatim` or `excerpt`; an agent's turn: `verbatim`, `excerpt` or `drop`; a tool-work group: `verbatim`, `truncated` or `drop` | `keep`; `truncate` (the result cut to 300 characters plus a note, the call kept); `drop` (call and result go; the turn's text stays as a plain assistant turn) |
| Runs in | the background job after a run | `maintainContext`, between iterations (`agentic-loop.ts:253-279`), and the forced case when output admission needs room (`:349-383`) |
| Writer of last resort | today's note over the pruned elder | the same |

The transcript boundary measures the whole transcript — prefix included —
against the transcript trigger, but the conversation part never changes
during a run: what the in-run compactor may fold is block 8 and, when the
prefix alone is over the transcript target (a conversation that opened just
under its trigger), nothing more. In that case the run continues over
target with the emergency rules below, and the conversation boundary corrects
it after the run. Stating this is what keeps "the conversation part never
changes during a run" and "the target is 0.5" from contradicting each other.

## The decision interface

deep.agent's engine takes a `PruneDecider`, which Nessie implements over the
decision helper's `checkEach` ([decisions.md](decisions.md)):

```ts
export type PruneItem = { id: string; kind: 'person' | 'agent' | 'tool_work'; tokens: number;
  whole: boolean /* the decider sees the entire item */; text: string; reference?: string }
export type PruneVerdict = { id: string; needed: number | null; verbatim: number | null }  // probability of "no"; null = unavailable
export type PruneDecider = (items: PruneItem[], state: PruneState) => Promise<PruneVerdict[]>
```

Two questions per item, both phrased so the confident answer we act on is
**no**:

- **`needed`** — "The agent will go on with this conversation. Does it still
  need to know that this happened — could anything it is asked next depend on
  it? Answer no only when it is clearly finished business: superseded by a
  later message, resolved, or noise."
- **`verbatim`** — "Does the agent need this item's exact wording — a number,
  a name, a path, a command, a URL, a decision, a constraint — rather than
  only knowing it happened?"

**Evidence rule: Jev drops only what it saw whole, or what can be fetched
again with its reference kept.** An item is sent whole when it is at or under
`PRUNE_WHOLE_ITEM_BYTES` (1,500). A longer message is sent as its head plus
the marker and can be **excerpted, never dropped** — the excerpt keeps the
row's id, so `message_history` reaches it. A tool result is a fetchable
thing whose reference is the call and its arguments: a long result can be
`truncated` (head kept, call kept whole) but the group is dropped only when
Jev saw it whole. A confident "no" about a head can therefore never lose
text the judge did not see.

**The state** each request carries: `goal` (the newest three person turns,
600 characters each), `agent` (name and role), `index` (one line per item
across the whole range — `#n author hh:mm first 80 chars` — collapsed from
the oldest until the state is under 12,000 bytes), `chunk` (which items this
request judges). The helper's packer sizes chunks against the real serializer
(`serializeDecisionRequest`, `decision-model.ts:60-79`): with items under
1,000 bytes and two questions each that is about 18 items per request, not
24. The helper owns the count.

**The sticky tool set is not judged**; it shrinks by the structural rule
([prompt-layout.md → The tool set](prompt-layout.md#the-tool-set)).

## Thresholds

- `PRUNE_DROP_MINIMUM` **0.9**: an agent turn or a tool group is dropped only
  when `needed` is a *no* at 0.9 or more.
- `PRUNE_EXCERPT_MINIMUM` **0.9**: a turn is excerpted, a result truncated,
  only when `verbatim` is a *no* at 0.9 or more.
- **A person's turn is never dropped**, whatever `needed` says.
- Anything unsure, unavailable or over the caps is kept verbatim. Doubt never
  loses data (`tech-and-run-budgets.md:260-289`).

Why 0.9 and not the plugin's 0.5: a tool the plugin dropped can be re-run; a
person's or an agent's earlier words cannot be re-derived, and a run pays for
what it lost only when it answers wrongly.

## The ladder

1. **Jev prunes.** Apply the verdicts. If the retained set is at or under the
   target: done, method `jev`.
2. **The note folds what is left.** Otherwise `selectCompactionSlice` runs
   over the pruned list with the target: the elder **agent turns and tool
   groups** become today's two-section note with sources verbatim
   (`deep.agent context-compaction.ts:231-263`); every elder **person turn**
   stays in the prefix as an excerpt beside the note; the tail stays; the
   newest person turn is pinned into the tail whatever the budget. Method
   `jev+note`. Jev's `keep` is a stage result, not final retention: a kept
   elder agent turn may be folded here, and the plan says so rather than
   promising otherwise. At the conversation boundary the previous row's note
   is the `previousNote` input of the new one (`context-compaction.ts:253-259`),
   so its facts and sources fold forward, and every previously kept item is
   judged again as an ordinary candidate; the old row is replaced whole.
3. **The note failed** (empty or thrown). Conversation boundary: write no
   row; the next run opens on the bounded raw window and its completion
   enqueues the job again. Transcript boundary: `trimToFit` with the pin.

**Postcondition.** A conversation row is written only when the retained set
is at or under the target. A transcript boundary ends at or under the target
or in the emergency rule. There is no "keep an above-target result" rung.

**Partial answers are applied.** A request that failed, timed out or was too
large marks only its items `unavailable`, and those are kept verbatim while
the other requests' verdicts are applied. Only when no request answered — no
lane, or nothing back by the deadline — does the ladder start at step 2 over
the unpruned list, which is today's behaviour; the event says why either way.

**Emergency overflow** (`inference-retry.ts:44-56`) trims with the pin:
deep.agent's `trimConversationToFit` gains `pin` and keeps system messages in
place instead of hoisting them (`worker/src/run/context-management.ts:138`),
and Nessie's copy is deleted. If the pinned turn and the system messages
alone exceed the input budget, the run stops with a stated failure ("the
request is larger than the model can read") rather than dropping the
request. Older person turns can be trimmed in an emergency; the newest
cannot.

## The completion judge

Pruning never touches a person turn, the note stage keeps person turns as
excerpts, the slice and the trim take a `pin` predicate — the `conversation`
/ `direct_prompt` adapter (`follow-up-review.ts:50-52`) — so `completionDigest`
(`run-decisions.ts:57-73`) finds its request after every path: pruning, the
note, a crash resume and an emergency trim. A test walks all four.

## Dropped items' URLs

The note keeps every URL verbatim (`context-compaction.ts:186-203`,
`:265-268`). The transcript boundary appends a "Sources seen (verbatim)" list
(`collectSourceUrls` over dropped and truncated results, at most 40) to the
omission marker. The conversation boundary needs none: a dropped message or
group is a row, and `history_lookup` reaches it.

## Latency and cost, measured not promised

| Boundary | Items | Requests | Wall time | Cost |
| --- | --- | --- | --- | --- |
| conversation, 300 items | ~290 candidates | ~17 at 18 items each, 6 in flight | 3 waves ≈ 1.2 s p50; one 4,000 ms deadline for the whole pass — chunks still open at the deadline are `unavailable` and kept | ≈ 150k input tokens ≈ $0.006 at $0.042/M |
| conversation, 600 items | ~580 | ~33 | 6 waves ≈ 2.2 s | ≈ $0.012 |
| transcript, 60 groups | 60 | 4 | 1 wave ≈ 0.4 s | ≈ $0.002 |
| generative fallback | the pruned elder | 0 | seconds to tens of seconds | the utility model's price over the elder |

Wall time grows linearly with items; it is paid in the background at the
conversation boundary, where nobody waits, and between iterations at the
transcript boundary. Jev's usage goes under `systemComponent:
'context-compaction'`, not into the run's totals, as every gate's does
(`tech-and-run-budgets.md:281-282`); the note's invocations go into the run's
sink as today (`run-loop-lifecycle.ts:65-67`), and a background note is
recorded through the job's own attribution with the covering run's id, which
is a durable ledger write, not the completed run's in-memory sink.

## The event

Every compaction writes one `run.context.compacted` `TaskEvent` on the run —
the job on the run whose completion enqueued it:

```
{ boundary, method: 'jev' | 'jev+note' | 'note' | 'trim', shadow, itemsJudged, kept, excerpted,
  truncated, dropped: { person: 0, agent, tool_work }, toolsShrunk, beforeTokens, afterTokens,
  requests, unavailable: { too_large, timeout, error }, jevLatencyMs, noteLatencyMs,
  counterfactual: { method, afterTokens } | null, verdicts: [{ id, needed, verbatim }] }
```

`verdicts` holds every item's two probabilities by id — ids and numbers, no
content, so the event is readable by everyone the run is — and is not capped
at 400; `choices` in the preparation record is the audit shape for the
one-request callers. A person watching the run sees `compacting` as a
thought-process status beside `checking_completion`; the number they read
afterwards is the cache share on Admin › Usage and limits.

## Shadow, and what happens if it fails

Under `NESSIE_FAST_COMPACTION=shadow` Jev is asked, the event records what it
would have done as `counterfactual`, and the ladder starts at step 2. Shadow
is invisible to people and ends **when enough compactions have been measured,
not after a fixed time**: 200 at each boundary, judged separately because they
are different tasks. The gate per boundary: no person turn would have been
dropped, no overflow, and a counterfactual fallback share under 20%.

If the **conversation** boundary fails its gate, Jev's message-level pruning
is not turned on: the conversation boundary keeps Jev for carried tool-work
groups only — the plugin's proven case — and messages go straight to the
note stage. If the **transcript** boundary fails, it stays at the note. The
flag values encode this: `off | shadow | on | tools-only`.

## Fixtures

Every fixture set for either boundary includes Czech and German turns, slang
and misspellings ("pls chk teh nubmers agian and ping me"), an emoji-only
turn, a deleted row, an image-only message, a person turn that is the latest
request and must survive every path, a superseded instruction ("actually
make it blue, not red") whose earlier turn is excerpted and never dropped, a
message over the whole-item size that can be excerpted but not dropped, a tool
group with a 30,000-character result and URLs past the preview, a group Jev
keeps verbatim, a carried tool-work group judged first, and a sticky
operation dropped by the structural rule and not by Jev. Each runs with a
scripted decider by item id, and once with a decider that times out, so
every rung is walked without Jev on the wire; the mock-LLM harness has no Jev
and proves only the fallback. Real Jev quality is what the shadow gate
measures.

The [goals/context plan](../../plans/2026-10-07-goals-context-and-learning.md) and
[working-context standard](../../standards/working-context.md) own exact protected
assignment admission, working-view edits, evidence retention and strategy pins
overlapping this seam. Existing preparation, memory and source authority remain
owned here; compaction does not replace those contracts.
