# Realtime resource and board adoption review

Source checkpoint: `b0f43dd696`, preserving the accepted F22/F23 owners from
`dd8aba0dea`. This is an ownership inventory and execution plan, not a measured
deferral or a protocol admission. F24, dependent F26 and F29 remain open until
the measurements and orchestrator's disposition below exist. The original
PERF-03 API 24/runtime 21 rerun passed at immutable `938df74f4a`, with zero skips;
that predates the later main architecture integration. The
[prepared resource evaluator](realtime-resource-evaluation.md) defines its exact
normal task proposal, ten isolated cells and eleven selector cells; execution
and current-main acceptance remain pending.

## Board snapshot ownership and maintenance cost

The canonical HTTP read is `GET /api/projects/:projectId/boards/:boardId/tasks`
in `api/src/routes/boards.ts`. It resolves the admitted project/board and active
sprint, then calls `listBoardTasksForUser` in `api/src/services/tasks.ts`.
`packages/team-admin/src/board-placement.ts` owns pool/filter/placement semantics;
`project-task-records.ts` maps the joined record. The API applies run-derived
disclosure, readable parents/epics and actor projection before returning it.
The frontend's existing `taskKeys.forBoard(projectId, boardId)` query remains
the full collection owner. `useSavedBoardCards` derives the existing narrow
`taskKeys.boardCards(projectId, boardId)` projection through the saved-read owner.
F23's content-free hints invalidate the source; no delta cursor exists.

| Change family | Existing owner examples | Why a task-row timestamp is insufficient collection coverage |
| --- | --- | --- |
| Ordinary create/edit/status/archive | `project-tasks.ts`, `project-task-update.ts`, `project-task-status.ts` | Inserts, removals and pool/filter changes need ordered upserts and tombstones, including readers that never cached the row. |
| Board/column moves and order | `project-task-move.ts`, `board-placement.ts` | Placement pins, status-derived columns and source/target board membership change together. |
| Board definition/default/filter/columns | `board-structure.ts`, `board-lifecycle.ts` | A definition/default change can move many rows without editing each task. Board deletion can move its pool. |
| Sprint membership and active sprint | `project-task-iteration.ts`, iteration services used by the board route | Changing the selected sprint changes the collection; sprint/epic exclusions must remain truthful. |
| Parent/epic/group relationships | `task-hierarchy.ts`, `task-grouping.ts`, `task-hierarchy-reads.ts` | Parent readability, child membership and epic progress are joined projections, including parents outside the visible sprint/cap. |
| Labels/types/comment and attachment counts | `project-task-records.ts`, task label/type/comment/attachment writers | Related-row changes alter the board DTO without necessarily changing `Task.updatedAt`. |
| External source imports/deletes/mapping | `board-source-apply.ts`, `board-source-remove.ts`, `board-source-structure.ts`, source writeback/activity owners | Source identity, labels/assets/comments and mapped states are separate writes and can change membership or projection. |
| Run-derived cards | Worker run creation/control/completion and API run/approval/trigger owners | Run output/status and prompt-derived disclosure affect task content and inclusion. Ordinary task writers are not complete coverage. |
| Current authority | `readTicketPermissions`, `createRunDerivedRecordReader`, selected-team/project/channel/grant owners | A grant or membership change can remove an unchanged task. External UOA changes are not local task transactions. |
| Current actor labels | `projectTicketActors`, `organizationPersonNames` | Names are current projections from the existing identity owner; a board protocol cannot introduce a duplicate durable human profile store. |

This is a family inventory, not a counted exhaustive writer audit. Before any
pilot admission, enumerate each actual writer/transaction/publication and its
commit coverage. The global SSE id is neither a board revision nor proof that
these transactions committed in replay order. F25's new routing column retains
original delivery scopes; it does not supply collection revisions or snapshots.
No board revision table/column, migration, delta endpoint or client protocol is
admitted by this inventory.

The current F23 owner, `facades/tasks/realtime.ts`, uses one non-resetting 16 ms
window per current team client. A task id/status hint conservatively retains
collection/epic/search coverage because it cannot prove a move destination or
filter exit. Task-specific facets narrow by id; board hints narrow by project;
overlapping prefixes collapse. F22's shared-handler owner remains
`facades/agents/realtime.ts`. A narrower request budget must not remove these
correctness reads merely because the common case edits one title.

## F24 measurement and conditional decision

The existing [browser recipe](realtime-performance-browser.md) registers 32
structural cells: 50/500 mixed ordinary/run cards, `board.updated`/`task.updated`,
1/5/20/100 separate frames and desktop/phone. Run one sample, zero warm-ups first
on a verified production artifact containing the exact F22/F23 source. Retain
all attempted/completed/failed/pending requests, fixture fulfilled bytes,
network-byte availability, CPU/long tasks and screenshots. Frame spacing may
cross the fixed 16 ms window; do not assert that every browser burst is one
timer tick. The deterministic unit regression proves the narrower coalescing
claim separately.

The first admitted structural execution completed at evaluator `8d114c5e3e`
against immutable production C `1d167956f6ced625dc05c73f6ac158c4fa997557`.
All 32 cells passed: 16 scenarios at desktop and phone, standard profile, one
sample and zero warm-ups. Independent before/after reads hash-checked all 346
served assets against the saved normal build manifest. Both changed F22/F23
owners (`facades/agents/realtime.ts` and `facades/tasks/realtime.ts`) were blob
identical to that product. The browser exited and C was released before D's build.

| Cards per default board | Ordinary / run-derived fixture rows | Attempted / completed board GETs per cell | Fulfilled / decoded snapshot bytes per cell |
| --- | --- | --- | --- |
| 50 | 25 / 25 | 1 / 1 | 60,691 |
| 500 | 250 / 250 | 1 / 1 | 607,342 |

These counts held for both event types and all 1/5/20/100-frame bursts. Every
cell had zero failed/pending board reads, one shared activity socket and no
page/console error. Supporting HTTP reads remain in the ledger: total attempted
requests vary from two to seven, so one board read is not one total request.
Across the complete matrix the ledger records 156 attempts, 139 completions,
17 failed requests and no pending request. Every failure is an aborted
`/api/calls/incoming` read. The reused read-cache fixture immediately ends its
empty SSE body; an attach snapshot can therefore be aborted by that attempt's
disconnect. This source-supported fixture limitation prevents a global-call
recovery conclusion from this matrix. All 32 board reads completed independently;
real or held-stream recovery remains separate required work.
The fixture's explicit fulfilled-body receipt and decoded browser body agree;
Chromium's reported transport size remains a separate field. No compression or
real API/network-byte saving is inferred from controlled fulfillment.

Raw `result.json` and all 32 original PNGs are on both hosts under
`PERF-07/board-C-1d167956f6-32-structural-attempt1`; the admission-before/after,
preflight, exit and log receipts sit beside that directory. The local derived
`board-C-structural-summary.json` retains each cell's exact counts and descriptive
CPU fields. Owner lint/types ran concurrently in separate outputs. This is
structural evidence, with no qualified latency or CPU comparison. Two 500-card
originals (desktop and phone, 100 task frames) were inspected by the owning agent;
the orchestrator's independent inspection of every original remains separate.

The observed remaining work is one full 607,342-byte snapshot for a 500-card
burst, rather than a snapshot per frame. This establishes a concrete remaining
transfer cost, not measured delta savings or complete writer coverage. No
protocol has been implemented/admitted and the broader semantic controls below
remain open. The maintenance decision must weigh that one-snapshot cost against
the ten distinct writer/projection families above; it cannot assume that an
ordinary task timestamp or global SSE id covers them. F26 is still ineligible.
The proposed retained `d9bf4fc3dc`/5975 artifact failed this prerequisite:
its agents realtime blobs differ and it has no `facades/tasks/realtime.ts`.
`PERF-07/board-d9-product-admission-refused.json` retains the exact blob hashes
on both hosts. No browser ran and no alternative artifact was substituted.
Maxis had 17.1 GiB free/7% CPU at that probe, Fedora 3%; subsequent resource
admission is separate. An unavailable eligible artifact is not evidence for a
delta deferral.

The first fixture covers only a default kanban board, no epics. Synthetic run
ids do not prove server run/disclosure authority. Follow with focused real DB
and rendered controls for explicit and sprint boards, epics, create/edit/delete,
cross-board moves/order, sprint/filter exits, source changes, grant loss and
two simultaneous writers. Compare the full client collection/order to a fresh
currently entitled snapshot after each operation. Separate service SQL/counts
from browser transport/rendering; use only the assigned DB07 and scoped cleanup.

The adoption criterion remains at least 10% relevant median/p95 latency or 25%
transfer/database/main-thread work, plus justified writer, storage, migration,
recovery and maintenance cost. A guessed one-row JSON payload is not measured
savings. Main latency claims require five warm-ups and thirty alternating pairs
on the same host/browser/build mode/profile in a reserved quiet window. Default
snapshot counts alone cannot close the complete protocol semantics.

Return one concrete decision to the orchestrator with the raw results: admit a
small domain-owned pilot with an explicit writer/authority/reset contract, or
record a measured deferral explaining the remaining cost and maintenance tradeoff.
Do not implement a broad delta platform first. F26 remains ineligible until a
successful admitted board pilot; PERF08 must record the resulting dependent
decision explicitly rather than infer eligibility from F23 coalescing.

## Replay resource inventory and required proof

| Owner | Current source bound / limitation | Required measurement |
| --- | --- | --- |
| Runtime replay selector | One MVCC statement validates cursor/retention and returns at most 5,001 candidates. Original JSON routing can participate in selection. | Real `EXPLAIN (ANALYZE, BUFFERS)` and rows/loops/buffers for sparse first and secondary audiences, unrelated orgs/small target, cold/resumed/empty. The cap does not bound scanned rows or JSON scope iterations. |
| Connection entitlement gates | Existing five-second issuance TTL, same-key pending promise sharing, failure retry and late/retirement fences. Five per-connection gate families live behind a WeakMap. | 5,000 same/distinct scopes, sequential and held-concurrent delivery; exact predicate/DB/UOA calls, success/denial/expiry, heap/in-flight/serialization. Expired distinct-key entries are not swept from the generic gate Map: inherited connection-lifetime memory must be measured, not called bounded. |
| Ordinary delivery authority | Cheap structural addressing, fresh selected-team gate, complete original resource/team gates, then typed resources. | Actual selected A/B original mixed scopes across live/replay/pending, current revocation and current human proof. Do not infer authority from payload prose or manufacture legacy scope sets. |
| Executor status | Resource custody is still checked directly for every event after the selected-team gate. | Keep the existing immediate-revocation regression unchanged and count every executor check; do not attribute a five-second resource cache to this lane. |
| User SSE write/queue owner | One ordered async chain per connection; cheap candidate addressing precedes queueing. Pending replay/live rows retain original scopes in memory; delivery rechecks authority and retirement. | Held hydration/live bursts, unrelated tenant rejection, pending lengths/heap and no late writes. The 5,000 replay cap does not itself cap a sustained live queue. |
| Current-call resource owner | One ephemeral replay batch; five-second expiry and finally cleanup. Live records and in-flight reads cap at 128; newer revision/uncovered invite subject refreshes. | 5,000 same/distinct calls and a batch crossing TTL: actual relational read counts, expiry's one recovery gap, withheld/delivered ids, cleanup and no legacy replay loop claim. |
| Essential current-state recovery | One global coalesced current-invites read on attach/recovery; query reconciliation plus scoped thread thinking/document reads. | Count actual HTTP and late generation retirement; old/new client/server rings, terminal transitions, unsupported endpoint versus resource denial and replay overflow. Generic Query invalidation alone does not prove call recovery. |

`api/scripts/measure-realtime-replay.ts` is prepared for eleven selector cells,
five warm-ups and thirty alternating SQL samples. It preserves different-work
secondary-audience cases instead of presenting the old empty result as faster
equivalent work. Use normal runtime prerequisites and the already migrated DB07;
do not reset/reapply the immutable migration. Physical host/VM/database activity
must be recorded. Compiler-overlap elapsed observations are descriptive only.
This selector driver does not measure delivery gates or real UOA transport.

For delivery costs, instrument the existing production collaborators and real
Postgres queries, with a controlled canonical UOA transport where needed. No
fabricated admitted actor or authority override. Keep same-key versus distinct
key denominators explicit: one shared team question per issuance window is not
a promise of one channel question across 5,000 different resources. Report
failure and TTL-crossing cells before proposing any resource correction. No
TTL widening, new caching framework or heap benchmark is authorized merely by
this source plan. Generic user-only mail/Apps/lease policy is not claimed solved
by the typed-call gate.

## F29 polling and remaining covered-owner proof

The [retained inventory](retained-read-inventory.md) records concrete callers,
shared globals, deliberate operation watchers and imperative targeted message
reads. Its three-layer passing UI model advances 60 ms, not a real 60-second
product observation. Run actual foreground idle/reveal/pull traces on three
retained layers, preserve their DOM/drafts/physical scroll and ordinary Back,
and count every page-specific poll plus global badge/session/revocation work.
Adapted covered observers must not poll; reveal adds one entitled owner read.
Same-key surviving observers must still complete. Do not widen staleTime or
change cadence to manufacture the result.

Explicit pull keeps all active reads on the actual team QueryClient while
registration is incomplete. Measure the visible adapted and unadapted reads
and legitimate global projections; covered adapted reads remain disabled.
PERF08's exact current-record deletion/disclosure/preview retirement GETs remain
necessary while covered and belong in the request totals. Required silent-writer
completion and gap reconciliation also remain. No zero-inactive-request or
page-only pull saving follows from disabled observers alone.

After these measurements, keep or change a remaining poll only by its actual
owner's recovery purpose, observed cost and event coverage. Preserve operations,
heartbeats and access retirement. Record intentional global/operation watches
and a bounded measured disposition for uncovered low-value cases; do not claim
that an initial primary-list registration covers all 34 traced adapters.

## Thread-local gap versus the rich inbox

The demonstrated defect is a global-only user-SSE gap. Its actual three-read and
distinct rich-page REDs are retained beside their corrected rendered GREENs. Do not
generalize either into an extra full inbox read on every thread-stream gap.

Current source separates the paths:

- `publishMessageDisclosureChanged` publishes `message.disclosure.changed` via
  `publishWs`, not the thread token SSE lane. API/worker committed reply helpers
  publish `message.reply` and, where permitted, `message.reply.meta` through that
  same global notification mechanism. The typed message lifecycle also carries
  updated/deleted events; unsupported silent writers retain full completion reads.
- `AdminShellLayout` mounts `useThreadActivityEvents` once. Disclosure/deleted/
  reply/metadata/alert events reset `threadKeys.activityRoot`; content/reaction/
  conversation events invalidate body activity pages. `thread.read` refreshes
  body pages separately from the compact summary. These consumers share the
  global user stream; its gap is the missed-coverage signal being repaired.
- `useThreadStream` handles its own `stream.*` thinking/document/content lifecycle.
  Its gap marks/invalidate only that thread's history/root/replies plus existing
  thinking/documents. It does not by itself prove a global lifecycle event was
  lost, and it currently does not refetch `activityRoot`.

The smallest remaining control is to deliver an actual global disclosure/delete
event while a rich page is covered and hold its reveal read: the existing reset
must remove its old inline bodies without an immediate covered GET, then one
reveal read must supply current content. Separately, a local-only thread gap
with the global transport healthy should exercise its existing owners and
produce no unproven extra inbox GET. A demonstrated committed writer that alters
the rich card but publishes only to the thread lane would justify a narrower
followup; none is established by the current global-gap counterexample. No
broad activity invalidation was added from this source question.

`admin/test/thread-activity-event-coverage-ui.test.tsx` now prepares that separate
local rendered control, using the actual shared global stream, actual thread
stream and rich page hook. It asserts the local gap's thinking/document/history
reads, no extra inbox/summary GET and a subsequent global frame proving that
stream remains live. Delivered disclosure and delete events each clear the
covered rich page through the existing reset, add no covered GET, and start
one held owning read on reveal; only a fresh empty response completes it.
The separate fresh local UI gate passed at `41743ee5f8` with zero failures,
skips or cancellations and nine normal prerequisite cache hits. The unchanged
rich-gap test separately produced its actual RED at `d68381af1c` and GREEN at
`41743ee5f8`. These controlled rendered results do not substitute for physical
browser frames, real API/SQL authority or qualified performance evidence.
