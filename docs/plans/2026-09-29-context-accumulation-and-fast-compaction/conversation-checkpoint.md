# The conversation context checkpoint

The durable row that lets every run of an agent open on the same compacted
prefix and append to it.

## Why a row

Every run is built from rows, and two instances must agree on what a run sees
without either keeping anything in memory
([horizontal-scaling/overview.md](../../standards/horizontal-scaling/overview.md),
invariant 1). The stepped window did that with arithmetic on a count
(`conversation-window.ts:11-13`). A compaction that depends on what Jev
answered cannot be recomputed by the next run, so the answer has to be stored.
It is stored as decisions about rows, not as text, so the prompt is
re-rendered from the rows and a change to any of them is detectable.

## The key

One live row per `(organization_id, thread_id, root_message_id, agent_id,
scope)`, with `root_message_id` null for a container thread's own
conversation and `scope` one of `thread` or `ticket_work` — a ticket-work run
reads a differently filtered window (`ticketWorkConversationWhere`,
`run-setup.ts:305`), so its decisions cannot be shared with an ordinary run of
the same agent in the same thread. Enforced by a unique index; the table is
`conversation_context_checkpoints`.

**Per agent, not per room.** A turn renders differently for each acting agent
— its own replies unprefixed, another agent's prefixed with its name
(`prompt.ts:107-131`) — and a note written in one agent's voice is wrong in
another's. Decisions could be shared; the note could not; one key is simpler.
The cost in a room with three agents is three compactions of one
conversation, each a few tenths of a cent through Jev
([fast-compaction.md → Latency and cost](fast-compaction.md#latency-and-cost)).
Open question 4.

**The Personal Assistant** is one agent whose runs in a shared room act for
different people (`onBehalfOfUserId`). They share a key. Rendering still
partitions the window per viewer (`prompt.ts:473-500`), and the note is built
only from what the room may read (below), so nothing one person may not read
is written for another.

## What it stores

| Column | Meaning |
| --- | --- |
| `cut_message_id`, `cut_created_at` | the newest message the decisions cover; everything after it is the tail, rendered verbatim |
| `covered_count` | how many non-`system` messages there were at or before the cut |
| `decisions` (JSONB) | `[{ id, keep: 'verbatim' \| 'excerpt' }]`, in order; a covered message not listed is left out of the prefix |
| `note`, `note_sources` (nullable) | the generative fallback's note and its verbatim URLs, only when pruning could not reach the target |
| `method` | `jev`, `note` or `jev+note` — what produced the row |
| `token_ratio` | the writing run's measured-to-estimated calibration, for the next run's fill check |
| `basis_scopes`, `disclosure_sources` (JSONB, validated by `BasisScopeSchema` / `PrivateConversationSourceSchema`, `worker/src/run/execute/disclosure-basis.ts:16`, `:29`) | what admitting the row admits into a run's sink (below) |
| `written_by_run_id`, `created_at` | attribution |

The sticky tool set is not on this row: it lives on the run row
(`Run.activeToolIds`, agent C's), and the boundary that writes this row also
applies C's shrink rule to it
([target-layout.md → The tool set](target-layout.md#the-tool-set)).

A `RunCheckpoint` stores a run's note and derives its basis from the run's
own `RunBasisScope` rows (`worker/src/run/execute/checkpoint.ts:93-100`).
This row is not a run's; its basis is computed from the covered turns at
write time, so it carries the scopes itself, the way `persistRunCheckpoint`
argues a checkpoint must (`checkpoint.ts:252-257`).

## When it is written

**At the end of a run, on a lane with Jev.** The completion follow-up
(`worker/src/run/execute/completion-followup.ts:42`, where memory
consolidation is enqueued at `:157`) computes the conversation's fill after
this run's reply and, when it is at or over the trigger, enqueues
`conversation.context.compact` with the idempotency key
`context-compact:<thread>:<root|none>:<agent>:<scope>:<cutMessageId>` — an
external fact, as invariant 3 requires (`work-durability.md` → 3). The job
carries the run's actor context, as the memory consolidation payload does
(`worker/src/run/memory-consolidation.ts:27-59`), builds the evaluator from it
with `systemComponent: 'context-compaction'` (the way history recall stamps
its own attribution, `history-recall.ts:267-280`), runs the engine, and writes
the row. If the fill has fallen under the trigger by the time it runs, it
exits.

**At the start of a run, as the fallback and on every lane without Jev.**
`prepareRunExecution` reads the row for its key, validates it (below), and
computes the fill of what follows. When no valid row covers a conversation
that is at or over the trigger — after an invalidation, on the first deploy,
or on a personal-subscription or local lane, which have no background
evaluator and pin their model per run (`run-inference.ts:123`) — the run
compacts before its first call, on that lane's own model for the note, and
writes the row the same way. This path costs the person the compaction's
latency once; the end-of-run path costs them nothing.

**Never mid-run.** The conversation part of the prompt does not change during
a run. The transcript boundary is the loop's own and writes nothing durable
beyond the crash checkpoint, as today. A run's tool findings reach the next
run only through the reply it posts — open question 5.

## Validity

A row is valid for a run when one aggregate over the covered range says
nothing has moved: `count(*)` equals `covered_count`, and neither
`max(edited_at)` nor `max(deleted_at)` is later than the row's `created_at`,
over `thread_id`, the root scoping, `role <> 'system'` and
`created_at <= cut_created_at`. An edit sets `editedAt`
(`api/src/services/message-edit.ts:68-73`); a delete sets `deletedAt` and
blanks the content but keeps the row (`:125-130`); a hard delete or an
inserted older row changes the count. There is no other redaction path for a
message. The check is one indexed aggregate per run start.

**An invalid row is deleted by the run that found it** (`DELETE … WHERE id
AND cut_message_id`, so a replica that already replaced it deletes nothing)
and the run proceeds without one: it loads the newest
`RAW_FALLBACK_MESSAGES` (200) rows at most, or fewer if that already passes
the trigger, compacts at run start if it is over, and continues. An edit far
back in a long conversation therefore costs one compaction, about a second on
a Jev lane.

**A renamed agent, an edited persona or a deploy** do not invalidate the row:
the anchor changes, the conversation does not. A sticky tool whose descriptor
changed is dropped at C's seed point by the availability revision check, not
by this row.

## Disclosure

The September plan declined summaries because a summary is derived text that
must inherit the basis of every message behind it, and a room-wide summary
cannot be shared between viewers who read different turns
([2026-09-27 → Decisions taken](../2026-09-27-history-lookup-and-cache-stable-context.md#decisions-taken)).
Both are true, and this is how the row satisfies them
([disclosure-boundaries.md](../../standards/disclosure-boundaries.md)):

- **The compactor covers only turns the room may read.** For each candidate
  turn it takes the lineage the window would admit
  (`conversationTurnLineage`, `worker/src/run/execute/private-conversation-lineage.ts:27-40`)
  and subtracts what the destination implies (`subtractImpliedScopes`, as
  `disclosure-basis.ts:232-236` uses it). A turn that leaves anything —
  an agent reply derived from another private conversation or a private
  document — is neither kept, excerpted nor described in the note; it is
  simply not covered, and after the cut it is gone from the prefix for
  everyone, reachable through `history_lookup` for those who may read it. The
  trade-off, accepted, is the same shape as the contained run's
  (`disclosure-boundaries.md:366-370`): the one person who could have read
  that turn loses it from the summary so the room does not lose the summary.
- **So the persisted basis is empty after subtraction, by construction**, and
  every viewer who may read the room satisfies it. It is still stored and
  checked at admission with `viewerSatisfiesBasis`, exactly as
  `loadRunCheckpointForRun` checks a note (`checkpoint.ts:121-146`;
  `disclosure-boundaries.md:225-245`), and a test pins that a restricted turn
  never enters the decisions — the emptiness is proven, not assumed, because
  an empty basis otherwise fails open (`disclosure-boundaries.md:18`).
- **Admission stamps what the covered turns would have stamped.** The row's
  `disclosure_sources` are the private original authors the covered turns
  admit (`prompt.ts:520-522`), and admitting the row calls
  `admitPrivateConversationLineage` with them, so a later `send_message` out
  of the room is gated as it is today when those turns are in the window.
- **A contained run** (`readsRoomHistoryAsRoom`, `memory.ts:214-219`)
  withholds a turn whose lineage would add to its reply basis
  (`prompt.ts:489-500`); a compliant row adds nothing and is admitted.
- **A viewer who still fails the basis** — an autonomous viewer that may read
  only unrestricted turns (`prompt.ts:411-414`) against a row that somehow
  carries one — gets the raw fallback window, never a partial summary.
- **Excerpts are verbatim substrings** of one row each; they carry that row's
  lineage and nothing new.
- **The run ledger is monotone and persisted before derived content**
  (`disclosure-boundaries.md:94-95`). The end-of-run job writes after the
  covering run's basis is persisted; the run-start path writes a row derived
  from rows alone, carrying its own columns.

## Rendering at run start

Given a valid row, `loadConversation` loads the rows named in `decisions`
plus every row after the cut, in `createdAt` order. A `verbatim` row is the
turn as today; an `excerpt` row is its first 300 characters and
` […<n> more characters; message <id>]`; a deleted row is skipped. Then the
viewer partition and the room-share rule apply as they do now
(`prompt.ts:473-500`). The state block goes first: one user-tier message —
"Earlier in this conversation, <n> messages before <time> were left out and
<m> shortened. Read them with `message_history` or ask `history_lookup`." —
and, when the row has a note, the fenced note under it in the shape
`buildCompactedMessages` already produces (`COMPACTION_NOTE_MARKER`,
`deep.agent/packages/agent/src/context-compaction.ts:275-285`). Same rows and
decisions give the same bytes; the only variance left is per viewer, as
today.

## Instances

No module-scope state; the row is the state. Two runs of one agent in one
thread cannot overlap (the per-(agent, thread) slot,
`packages/db/src/thread-serialization.ts`), but a run-start compaction on one
replica can race the previous run's end-of-run job on another. **First writer
wins:** with no row for the key the write is `INSERT … ON CONFLICT DO
NOTHING`; with a row it is `UPDATE … WHERE id = <previous> AND cut_message_id
= <previous cut>`. A writer whose statement affected no row discards its
result — a few tenths of a cent of Jev, or one note — and reads the winner.
The keyed job collapses N replicas' enqueues into one (invariant 3). A
superseded row is overwritten in place; nothing accumulates.

## Retiring the stepped window

`conversationWindowSize`, `worker/src/run/execute/conversation-window.ts` and
its test go. `loadConversation` takes the checkpoint's cut and decisions, or
the raw fallback cap when there is none; the conversation is then everything
after the cut, and for a fresh conversation everything. The standard's
paragraph ("A run opens with what the run before it opened with",
`tech-and-run-budgets.md:70-87`) is rewritten around the row, and the
September plan gets a line at its top saying its "drop at an advance" decision
is superseded by this one.
