> Historical September proposal, archived on 2026-10-12. This is not a delivery record or an implementation contract. The [rebased plan](../../plans/2026-09-29-prepared-runs/overview.md) records current ownership, remaining goals and delivery order.

# The conversation context checkpoint

The durable row that lets every run of an agent open on the same compacted
prefix and append to it. It stores decisions about rows, not text, so the
prompt is re-rendered from live rows and every change to them is either
self-healing or detected.

## The key

One live row per **conversation key** `(organization_id, thread_id,
root_message_id | none, agent_id, scope)`, `scope` one of `thread` or
`ticket_work` — a ticket-work run reads a differently filtered window
(`ticketWorkConversationWhere`, `run-setup.ts:305`), and the same predicate
is applied to candidates, count, fill and validity, not only to the key. The
key is stored as one NOT NULL text column `conversation_key`
(`<thread>:<root|none>:<agent>:<scope>`) with a unique index, beside the
typed columns for joins: PostgreSQL treats NULLs as distinct
(`schema.prisma:3312-3316`), so a nullable root in a unique index would not
make first-writer-wins real for container threads. Table:
`conversation_context_checkpoints`.

**Per agent, not per room**, because a turn renders per acting agent
(`prompt.ts:107-131`) and a note in one agent's voice is wrong in another's.
The Personal Assistant's runs for different people share one key; rendering
still partitions per viewer and the row covers only what the room may read.
The same key is the sticky tool set's identity
([prompt-layout.md → The tool set](prompt-layout.md#the-tool-set)).

## What it stores

| Column | Meaning |
| --- | --- |
| `cut_created_at`, `cut_message_id` | the cursor `(created_at, id)` of the newest item the decisions cover; the tail is everything after it in `(created_at, id)` order |
| `covered_count` | non-`system` messages at or before the cut under the scope predicate |
| `decisions` (JSONB) | `[{ kind: 'message', id, keep: 'verbatim' \| 'excerpt' } \| { kind: 'tool_work', runId, group, keep: 'verbatim' \| 'truncated' }]`, in order; a covered item not listed is left out of the prefix |
| `note`, `note_sources` (nullable) | the generative fallback's note and its verbatim URLs, only when pruning could not reach the target |
| `method` | `jev`, `jev+note`, `note` |
| `source_revision` | `(covered_count, max(updated_at))` over the covered range, read **before** the compactor read any row |
| `generation` | monotone integer, +1 per rewrite of the key; the CAS token for update and delete |
| `token_ratio`, `token_ratio_model` | the writing run's calibration, keyed by model |
| `covered_basis`, `covered_sources` (JSONB) | the **union, before subtraction**, of every covered item's lineage (`BasisScopeSchema`, `PrivateConversationSourceSchema`, `worker/src/run/execute/disclosure-basis.ts:16`, `:29`) |
| `written_by_run_id`, `created_at` | attribution |

The sticky tool set is not here; it lives on the run row (Rule 2). This row's
`generation` is what tells a run a boundary passed (Rule 3).

`Message` gains `updated_at DateTime @updatedAt`. Every Prisma write bumps
it — content, `metadata`, `rootMessageId`, `deletedAt`, redaction — which is
the one revision the schema lacks today (`schema.prisma:3319-3320`; the
metadata write at `external-conversation-store.ts:58-61` never touches
`editedAt`). A raw SQL write would bypass it; none exists for messages.

## When it is written

**In the background, after a run — never in front of a person's answer.**
The completion follow-up (`worker/src/run/execute/completion-followup.ts:42`,
beside the memory consolidation enqueue at `:156-169`) computes the
conversation's fill after this run's reply and, when it is at or over the
trigger, enqueues `conversation.context.compact` with the idempotency key
`context-compact:<conversation_key>:<cut_created_at>:<cut_message_id>` — an
external fact, as `work-durability.md` → 3 requires. The job carries the
run's actor context the way memory consolidation does
(`worker/src/run/memory-consolidation.ts:27-59`) and builds the Jev lane from
it with `systemComponent: 'context-compaction'`. Before reading anything it
re-resolves the actor's live authority and the destination's live implied
scopes; enqueue-time context is not durable permission.

The job: read `source_revision`; read the rows; run the engine
([compaction.md](compaction.md)); write the row with a single statement that
inserts only when no row exists for the key, or updates only when
`generation = <the generation it read>` **and** the live `source_revision`
still equals the one read first. A writer whose statement affected no row
discards its result and reads the winner. The keyed job collapses N replicas'
enqueues into one; a lost race costs a few tenths of a cent of Jev, never a
wrong row.

**Lanes without Jev** (personal subscriptions, local models) run the same job
with the ladder starting at the note, on that lane's pinned utility or run
model. Still in the background.

**Never at run start and never mid-run.** A run that finds no valid row does
not compact; it opens on the bounded raw window below, and its completion
enqueues the job. The conversation part of the prompt never changes during a
run; the transcript boundary writes nothing durable beyond the crash
checkpoint.

## Validity

A row is valid for a run when all four hold:

1. **Source revision.** `(count(*), max(updated_at))` over the covered range —
   `(created_at, id) <= (cut_created_at, cut_message_id)`, `role <> 'system'`,
   the scope predicate — equals the stored `source_revision`. One indexed
   aggregate. An edit, a delete, a metadata write, a redaction, a root move
   or an inserted older row all move it.
2. **Live destination.** Every scope in `covered_basis` is implied by the
   run's live destination (`impliedByDestination`,
   `disclosure-reply-basis.ts:187-198`, over the bindings the run context
   already loads at `lifecycle.ts:465-469`), and every `covered_sources` entry
   is one the destination admits. An agent bound when the row was written and
   unbound since fails this check, which is the leak a stored empty basis
   would otherwise open: the original turn would be withheld from a viewer
   who no longer passes `agent:<id>` (`agent-visibility.ts:54-83`) while a
   note derived from it would pass everyone
   (`disclosure-predicate.ts:52-54`). The same staleness exists in
   `RunCheckpoint` admission today (`checkpoint.ts:154-156`); this row does not
   inherit it.
3. **Viewer.** `viewerSatisfiesBasis(covered_basis, viewer)` for the run's
   viewer, as a `RunCheckpoint` is checked (`run-setup.ts:396-399`).
4. **Generation.** The run records the `generation` it admitted in its
   preparation record ([run-preparation.md](run-preparation.md)).

An invalid row is deleted by the run that found it with `DELETE … WHERE id
AND generation`, so a replica that already replaced it deletes nothing, and
the run proceeds on the bounded raw window. The next completion enqueues a
rebuild. A renamed agent, an edited persona or a deploy do not invalidate the
row: those bytes are rendered live and cost one cache miss.

## Without a valid row

The first run of a legacy conversation, the run after an invalidation, and
every run on a lane whose job has not yet run open on **the bounded raw
window**: the newest messages, in `(created_at, id)` order, whose estimated
fill stays under the conversation **trigger**, loaded newest first and cut at
the first row that would cross it. Nothing is silently lost: the state block
says "<n> earlier messages are not shown; read them with `message_history` or
ask `history_lookup`", `n` from the same count the validity aggregate uses.
There is no row cap; the bound is tokens, so a 1,000-message thread of short
turns opens on far more than 200 of them and a thread of long ones on fewer.
This costs the person nothing: no compaction runs in front of the answer.

## Disclosure

The compactor covers only turns the room may read: for each candidate it
takes the lineage the window would admit (`conversationTurnLineage`,
`private-conversation-lineage.ts:41-55`) and subtracts what the destination
implies at write time (`computeReplyBasis` → `impliedByDestination`); a turn
that leaves anything is neither kept, excerpted nor described in the note. It
is simply not covered, and after the cut it is gone from the prefix for
everyone, reachable through `history_lookup` by those who may read it — the
contained run's trade-off (`disclosure-boundaries.md:402-416`), accepted for
the same reason: one person loses one turn from the summary so the room does
not lose the summary.

What is stored is the **pre-subtraction union** (`covered_basis`,
`covered_sources`), and admission re-subtracts live (validity 2). The
persisted remainder is not stored at all, because a remainder is a statement
about one destination snapshot and bindings move. A test pins that a
restricted turn never enters the decisions, the Jev state or the note's
input — the filtering happens before evaluation, not after.

Admission stamps what the covered turns would have stamped: the row's
`covered_sources` go through `admitPrivateConversationLineage`, so a later
`send_message` out of the room is gated as it is today when those turns are
in the window. A contained run (`readsRoomHistoryAsRoom`) admits a row that
adds nothing to its reply basis, which a covered-only row cannot. Excerpts
are verbatim substrings of one row each and carry that row's lineage.

## Carried tool work

A run's tool calls and results carry into the conversation, the way Claude
Code and Codex keep them in the transcript, so the next run reads them from
the cache instead of fetching again.

- **Stored** at the run's terminal transition as `run_tool_work` rows: one per
  run, `groups` JSONB — each group an assistant tool-call turn, its results
  and the tool-images turn that follows, exactly as rendered in block 8, with
  each result already cut to `CARRIED_RESULT_CHARS` (4,000) and passed
  through the same redaction `ToolCall.outputPreview` gets. Bound at 128 KB
  per run and 2 MB per conversation key; a run over its bound stores its
  newest groups whole and lists the dropped groups' calls as one-liners; a
  key over its bound loses its oldest rows, and both are counted in the
  compaction event.
- **Placed** in the prefix immediately before the run's posted reply (the
  run's `completedAt` when it posted none), in the cursor order, and covered
  by the checkpoint as items of kind `tool_work` with `verbatim` or
  `truncated` (the result cut to 300 characters plus its call). Jev judges
  these first and they are the first to go.
- **Stamped** with the run's consumed sources as of the time the group's
  results landed (the sink is append-only, so a group carries a prefix of it),
  and covered under the same rule as messages: a group whose sources leave a
  remainder after destination subtraction is not carried into the prefix.
  A Personal Assistant reading one person's mailbox in a shared room therefore
  never carries that read into another person's run.
- **Not carried:** the run's reasoning text between calls beyond the
  assistant turn's own content, prepared card calls, and anything from a run
  the scope predicate excludes.
- **Deleted** when a checkpoint's decisions drop the group and when the run
  is purged; `ToolCall` rows stay the audit record.

## Rendering at run start

Given a valid row, `loadConversation` loads the rows named in `decisions`
plus every message after the cut, in cursor order, with the `run_tool_work`
rows in their places. A `verbatim` message is the turn as today; an `excerpt`
is its first 300 characters plus ` […<n> more characters; message <id>]`; a
deleted row is skipped; a `truncated` group is its call and 300 characters of
each result. Then the viewer partition and the room-share rule apply as they
do now (`prompt.ts:476-500`). The state block goes first, and, when the row
has a note, the fenced note under it in the shape `buildCompactedMessages`
produces (`deep.agent/packages/agent/src/context-compaction.ts:275-285`).
Same rows, same decisions, same bytes.

The rendering lives in a new `worker/src/run/execute/conversation-checkpoint.ts`
(read, validate, admit, render); `prompt.ts` (557 lines) and
`agentic-loop.ts` (551) are over the file cap and gain nothing.

## Retiring the stepped window

`conversationWindowSize`, `worker/src/run/execute/conversation-window.ts` and
its test go. `loadConversation` takes the checkpoint's cut and decisions, or
the bounded raw window. `tech-and-run-budgets.md:70-87` is rewritten around
the row, and the 2026-09-27 plan's "drop at an advance" bullet (`:124-128`)
gets a line saying this plan supersedes it.

The [goals/context plan](../../plans/2026-10-07-goals-context-and-learning.md) and
[working-context standard](../../standards/working-context.md) own exact protected
assignment admission, working-view edits, evidence retention and strategy pins
overlapping this seam. Existing preparation, memory and source authority remain
owned here; compaction does not replace those contracts.
