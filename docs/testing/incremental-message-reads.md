# Incremental message reads (PERF-08 / F27)

The owning surfaces are existing channel conversations and their reply panels.
Their existing edit, delete, reaction, disclosure and thread doorways remain the
entry points. This tranche changes read/cache work behind those surfaces and
adds no product UI, endpoint, cache authority, pagination or navigation framework.
Documents deltas remain held until the PERF-07 board pilot is admitted.

## Read contract

`facades/threads/message-updates.ts` coordinates each canonical message query
inside its current team/account/API-origin generation. A known loaded root needs
one single-message GET, independent of 1/5/20 loaded pages. A reply needs that
read plus one root GET when its root is cached. It replaces the row on existing
main/reply pages and detail only, preserving order, boundaries, empty pages and
all cursors. It does not reuse the newest-message insertion function for edits.

Concurrent event requests share their pending read. A later event or local
mutation supersedes an earlier response and obtains the current canonical row
after the write settles. Reactions supersede pending full-record reads as well.
Each affected cached copy has an exact Query-instance receipt covering its data,
successful/error update counters and pending-read identity. All receipts are
checked before any publication or refusal, including newly added/replaced
queries and deeply equal newer successful reads. A newer restricted detail
projection cannot be overwritten by an older readable history response. An old
refusal cannot clear a newer successful or replacement query. Conflicts obtain
a fresh targeted read, limited to three attempts per pending message owner before existing scoped
reconciliation; continuous churn cannot create an unbounded read loop. Deferred
reconciliation retains exact Query objects, so a removed query's timer cannot
invalidate a replacement with the same key. Reply events/mutations received
while a root refresh is pending are rechecked afterward and read again.
Required full reconciliation also retains an exact Query/current-generation
receipt naming the promise that preceded it. Targeted cancellation immediately
queues that full read again, independently of the targeted GET. A pre-completion
initial response may fill the feed but must be followed by a fresh full read;
manual cache writes cannot satisfy that obligation. Only an actual successful
new full-query promise discharges it, including an authoritative empty result.
Fresh failures retain stale coverage without starting a timer retry loop.
Removal, generation retirement and fresh success release the receipt/listener;
no message body is copied into coordination state.
`isThreadReadReconciliationPending(client, queryKey)` exposes that exact
current-query/current-generation receipt to the existing retained-surface owner.
QueryCache carries start/clear notifications, including already-stale disabled
queries and listeners registered before the receipt. Starting the obligation
marks the existing query stale; clearing republishes its current freshness
without changing data. Manual/targeted cache writes retain the owed full-read
staleness so revealing a disabled reader still starts its canonical request.
The selector never creates a query or authorizes a read.
PERF-07 owns the hook presentation and covered-gap/reveal verification.
Its gap owner can call mark-only `requireThreadReads(client, actualQueries,
'withhold')` before the existing awaited invalidation, adding no timer or GET.
The same receipt has one presentation field: ordinary completion/retry uses
`retain`; an explicit gap upgrades it to `withhold` until release. Later retain
requests, manual writes and failures cannot downgrade it.
`isThreadReadPresentationWithheld` exposes only that presentation decision;
ordinary completion does not blank an otherwise valid visible feed.
The first history read is allowed to finish; cancelling a later history refresh
preserves accepted optimistic sends rather than reverting its cache snapshot.
Unknown rows, changed structural placement, repeatedly conflicting cache writes,
system ticket-event rows and transient/output failures retain scoped history
reconciliation. None creates a record from event fields.

The existing API GET validates UUID parameters and validates server output at
the HTTP adapter. Its functional service uses the existing thread admission,
canonical live UOA entitlements and disclosure projection. The admitted opaque
request receipt is shared, then retired with the response; the next request is
fresh. The optional root unread count reuses `loadUnreadReplyCounts`, including
ties, root read markers, own/deleted/system replies and legacy cursors. Reply
bookkeeping remains the existing source for reply count/latest time/participants.

A canonical withheld row replaces old content and social metadata. Deleted or
withheld rows retire inbox previews before asking that bounded projection to
re-read. Message-not-found removes only the named row and its detail/root panel;
thread/session refusal removes that thread's bodies. Permanent refusals never
preserve the old body as a successful cache result. Transient failures preserve
the existing content and retry through the scoped owner. In every branch a
retired generation is prevented from writing into the replacement context.

Pending inbox body reads are part of the affected set even when their initial
data is undefined or their cached page lacks the target: response membership is
unknown until that read finishes. An accepted restriction, deletion or permanent
refusal cancels those exact fetching/paused Query instances through the existing
read-cancellation owner and schedules one coalesced owning projection refresh.
Known affected previews are cleared; cached pages without affected rows remain
visible while their unsafe pending response is replaced. Unknown-coverage and
retry-limit reconciliation also cancels pending inbox body reads before their
owning refresh. The compact attention summary is excluded. Neither an earlier
pending response nor a removed query's deferred retry can restore a body into
the current/replacement query.

All message/history/detail data remains memory-only under the existing
`read-cache-policy`; this change adds no disk-eligible family. Explicit unsent
draft behavior is unchanged. Bodies do not enter lifecycle events.

## Writer coverage and retained reconciliation

| Writer | Publication and client behavior |
| --- | --- |
| Human edit/delete (`api/src/routes/threads.ts`, `services/message-edit.ts`) | Existing `message.updated` / `message.deleted`; both use targeted reads for loaded rows. |
| One-message disclosure grant (`services/disclosure-grant-realtime.ts`) | Existing `message.disclosure.changed`; canonical projection decides whether the body is readable. Standing grants retain full scoped reconciliation because they can change more than one row. |
| Credential redaction (`services/agent-card-secret-placement.ts`, `agent-card-response-announce.ts`) | Existing content-free `message.updated` names the redacted message; the target read uses the current disclosure decision. |
| Worker `message_edit` / `message_delete` (`run/pa-tools/agent-messages.ts`) | Added publication after the successful edit transaction/delete. Selection keeps agent/principal ownership and adds the canonical selected-team predicate. Events contain committed ids/time only. |
| Worker `react` add/remove | Added typed `message.reaction` on the target thread SSE lane and canonical target WS scopes. Removal announces exact selected reaction ids; principal identity remains on the committed reaction. |
| Working marker, orchestrator acknowledgement, completion reaction | Existing typed reaction mutations remain on the existing reaction owner, including initial-read/cancellation/restart coordination. |
| New message/card/workflow metadata | Existing create transaction and new-message event remain authoritative. New-message insertion/send behavior is unchanged. |
| Rolling watch completion (`execute/completion-followup.ts`) | Existing `message.updated` permits a loaded old row to refresh. Full completion reconciliation remains because other in-run writers below can be silent. PERF-07 owns completion placement/gap consumers. |
| DeepSignal digest folds (`packages/team-admin/src/deepsignal-digest.ts`) | A fold changes an existing displayed body/metadata; `control/deepsignal-insight.ts` announces only a new posted row. No complete lifecycle coverage is claimed. Retain completion/focus/gap reconciliation. |
| Dashboard embed placement (`packages/dashboard/src/services/dashboard-embeds.ts`) | Changes displayed `metadata.dashboardEmbeds` via API or worker tools without a generic message lifecycle event. Retain existing dashboard owners and completion/focus/gap reconciliation. |
| Approval card status (`packages/team-admin/src/approval-card.ts`) | Changes displayed approval metadata. Existing approval events/queries remain; generic message lifecycle completeness is not claimed. |
| Ticket work session withdrawal (`control/ticket-work-session-withdraw.ts`) | Physically removes displayed closed-vocabulary system event rows. Single-message GET intentionally excludes system rows, so existing full scoped reconciliation remains. |
| Mail folder/spam projection (`api/src/services/agent-mail-folders.ts`) | Soft-deletes inbound chat references under the mail owner. Mail change/recovery and scoped reconciliation remain; no universal message-event claim. |
| Hidden internal/client/ticket/mailbox kickoff rewrites; external correlation/decision metadata | Internal prompts or bookkeeping do not change the rendered message projection. They are not blindly published. Existing recovery remains. |

`message-lifecycle.ts` uses the actual target thread/channel selected from the
message, never the current run's conversation. It reuses
`buildRealtimeScopesForChannel` unchanged: ordinary targets retain organization
and channel routing; delegated system DMs retain channel-only routing. The
organization lane is a doorway, not permission. Current server delivery checks
remain responsible for channel and disclosure entitlement, including newly
acquired membership after stream attachment. The event carries no body,
source basis or fabricated `restricted` decision.

Publication failure after a successful write still follows the existing tool
error/retry contract; this tranche adds no transactional outbox. Duplicate
reaction/event delivery is tolerated by canonical row ids and entitled reads.
Completion, focus and gap reconciliation must remain available for publication
failure and the unsupported writers above. The bounded-read acceptance is named
for known lifecycle events and client mutations, never all `stream.done` events.

## Focused verification

The `test:incremental-message-reads` Turbo gate includes:

- Admin unit: `test/thread-message-updates.test.ts`,
  `test/thread-message-update-races.test.ts`,
  `test/thread-message-update-previews.test.ts`,
  `test/thread-message-reconciliation.test.ts`, existing
  `test/thread-reaction-updates.test.ts`, `test/thread-message-history.test.ts`,
  `test/sent-message-cache.test.ts` and query-key invariants.
- API PostgreSQL/HTTP: `test/thread-message-incremental-read.test.ts`, existing
  `test/reply-threads.test.ts` and `test/message-read-disclosure.test.ts`.
- Worker unit: `src/run/pa-tools/message-lifecycle.test.ts` and
  `src/run/pa-tools/agent-messages.test.ts`.
- Worker PostgreSQL: `test/db/message-tool-lifecycle.test.ts` and existing
  `test/db/message-disclosure-grant-revocation.test.ts`.

Package tests must run through Turbo with `DATABASE_URL` exported and zero DB
skips. Worker DB work precedes API DB work under the repository's existing
ordering. Rebuild the changed worker before a running embedded API is used.
Typecheck/lint/build scope is admin, API and worker plus their changed dependencies.

The PostgreSQL test compares the one-message root projection against the real
history owner before/after read markers and soft deletion, including a denied
root and missing/foreign ids. It checks empty/missing roots avoid the unread
aggregate, draining real Prisma query events with a marker before each counter
reset and assertion. Signed HTTP uses the real JWT verifier, admission/global hooks,
request receipt and canonical UOA reader with only the upstream transport
controlled. It checks positive/restricted reads, two independent teams, retired
team membership, upstream denial/unavailability and missing/deleted root ids.
Worker PostgreSQL checks actual target publication after committed edit/delete
and a same-author foreign-team denial. Unit tests cover failures without publish,
target scopes, content-free events and exact reaction removal.

The held-response unit regressions also cover readable/restricted projections
across existing and newly mounted detail queries, a deeply equal newer success,
stale 403/404 refusals against newer successes and same-generation replacement
history/detail queries, and event/mutation v2 while the reply's root read is
held. They require a fresh targeted follow-up and preserve all loaded cursors.
Continuous competing reads assert bounded work and scoped recovery; a deferred
retry cannot invalidate a replacement query merely because its key is the same.
The 26 preview regressions hold initial and nonmatching-page refetches for both
current page envelopes and legacy infinite data across restricted/deleted 200,
403 and 404. They release the earlier readable response after retirement and
require zero body revival with one owning recovery. Replacement-query cases
require a fresh target receipt before cancellation, then bounded recovery.
Paused reads must cancel their earlier promise and resume only the replacement;
retired-generation successes/refusals must leave a new generation's pending
preview untouched. Three conflicting target receipts must use scoped recovery
without leaving an unknown pending preview alive. A nonempty unrelated card
must remain readable throughout nonmatching-page recovery, and the compact
summary remains independent.
The 15 required-read regressions hold real Query promises across initial and
cached refetches, a mutation-waiting targeted GET, replacement/retired queries,
duplicate completions, manual/targeted cache writes and fresh 403/404/503 errors.
The full two-page canonical result must settle while the target GET is still
held, preserving unrelated unpublished-writer changes and page boundaries.
Both nonempty and authoritative empty fresh results must stop further recovery.
The pure selectors also check existing QueryCache notification ordering,
already-stale disabled reads, manual updates, sticky gap withholding versus
ordinary completion, failure, removal and generation retirement.

Local-only rendered scenarios are discovered by the existing
`test:e2e:interface-performance --ticket PERF-08` harness:
`perf-08-message-updates-{1,5,20}-pages`. They load 50 records
per page through the existing channel/composer, edit the oldest loaded row,
react, deliver a content-free lifecycle event and delete. Each action must cause
one row GET and zero history GETs. Readiness awaits the canonical GET and the
closed edit control; live editor text is not proof of a saved row. Lifecycle
events use actual routed WebSocket frames through the admitted idle-socket
fixture's optional observer hook. The scenarios verify every retained message
through physical scroll traversal, a single older-row placement, the unsent
draft, remaining reachability and no saved bodies.
Run headless at desktop 1280 and phone 390. These are request/correctness probes,
not the 5-warm/30-pair latency protocol; they make no elapsed-time claim.

The separate `perf-08-supported-mutations-{1,5,20}-pages` scenarios compare the
same edit, reaction and delete controls on the frozen and incremental products.
They reuse one controlled message fixture and row doorway with the four-action
probe. Set evaluator-only `PERF_08_READ_MODE=history` for the frozen baseline or
`PERF_08_READ_MODE=detail` for the incremental candidate; missing/unknown values
fail before preparation. This setting chooses the expected read contract only,
never product behavior. The explicit contract and role are recorded in the
fixture and result. A single capture still has the common runner's `candidate`
label even when the product is the baseline; the explicit role and supplied
`--product-revision` identify that capture without inferring from its URL.
An all-PERF-08 candidate invocation therefore sets `PERF_08_READ_MODE=detail`;
`--scenario` can select the original four-action probe without that input.

Before each mutation, response listeners are armed for every loaded history
cursor on the baseline or the canonical one-message GET on the candidate. The
next action waits until those real responses have finished, then verifies the
saved row, reaction or tombstone. Results retain observed per-action history
and detail counts, decoded bytes and available browser response-body byte sizes.
The unsent composer draft, complete loaded row order, deletion placement,
body-free saved storage and viewport width are checked on both products. No
external lifecycle event is invented for the frozen product.

Run these as two independent captures with the same browser and fixtures.
The frozen baseline is preview mode and the retained candidate is dev mode;
these captures support API request/response-byte comparison only. Qualifying
paired latency work must use the same production build mode separately. The
three-action comparison is separate from the six four-action results below.
An initial twenty-page candidate phone run reached edit/reaction successfully
but timed out on a hidden Delete toolbar; its failed artifacts remain retained.
The shared evaluator reopens touch actions through neutral row padding, avoiding
a nested reaction button. A second failed attempt showed that a pre-gesture
state check and two assumed toggles could still end closed across the idle timer.
The evaluator now observes and records actual open/fading state after each real
gesture and paint, bounded to three attempts. It requires a visible strip without
forcing hidden controls or changing the product's normal idle behavior.
The final twenty-page phone run passed, with open/non-fading state observed
after each first gesture. Both prior failures remain retained.

## Evidence status

Maxis verification at `13e6fe61bb` passed the normal three-owner focused gate,
lint and typecheck chain (120/120 tasks): admin 88, worker 14 and API 13 tests,
all with zero failures, cancellations or skips. A separate normal admin Turbo
invocation included the newly added required-read file and passed 101/101 tests.
PostgreSQL used the exclusive `nessie_interface_perf_20261016_08` database,
created empty and migrated through all 619 migrations. The strengthened query-log
marker and populated-root positive control passed. The pure pending-selector
and manual-staleness repair passed the official admin gate at `4b5fb620b5`:
102/102 tests with zero failures/cancellations/skips and 32/32 lint/type/test
tasks. The mark-only/sticky presentation extension and its fifteenth owner
regression then passed the normal admin gate at `d8ffa98e7f`: 103/103 tests,
zero failures/cancellations/skips, and 32/32 lint/type/test tasks (29 cached).
Its log is `focused-admin-103-d8.log`; unchanged API/worker DB evidence was not
replayed for this admin-only extension.

All six local headless cases passed at `4b5fb620b5` on Maxis, against the owning
channel surface at fixed 6064/6065 in dev mode: 1/5/20 loaded pages, each at
desktop 1280 and phone 390. Each case performed four single-message GETs and
zero history GETs after loading, across edit, reaction, external lifecycle event
and delete. The four detail responses totalled 2,060 body bytes in every case,
independent of loaded pages. Each case reported zero page and console errors.
Desktop and phone originals were inspected: the existing deletion tombstone,
remaining messages, composer and navigation rendered correctly. All three page
counts produced identical final pixels within each viewport.

The same single-sample run recorded CPU over the four actions plus its settle
window. These are raw observations, not comparative performance acceptance:

| Loaded pages | Desktop task / script ms | Phone task / script ms |
| --- | --- | --- |
| 1 | 1,540.516 / 1,213.515 | 1,733.300 / 1,366.367 |
| 5 | 4,856.536 / 4,260.383 | 5,108.556 / 4,606.352 |
| 20 | 18,117.872 / 16,461.864 | 19,246.311 / 17,632.877 |

The loaded-feed rendering cost still grows; bounded network work does not prove
bounded CPU work. This was controlled HTTP, dev mode, zero warmups and one
sample per cell, with a separate compiler allowed on the host. It is separate
from real PostgreSQL evidence and the paired latency protocol, and supports no
CPU or elapsed-time improvement claim. Result JSON, six PNGs and the final log
are retained under `PERF-08/controlled-http-final` and `headless-final.log` in
the external performance evidence directory on Maxis and Minis.

Failed probes remain retained. Corrected probes await actual canonical reads,
preserve touch-menu state, deliver real routed socket frames and use the
existing deletion tombstone. The parent's independent four-cell review of
5/20 pages at desktop/phone passed edit, reaction, lifecycle and delete, draft,
loaded order, storage, errors and viewport checks; all 20 stage originals were
personally inspected. Source checks use this worktree's configuration and file
scope. Minis installed its own dependencies offline with zero downloads. Its
existing schema build outputs were transported only from this worktree's own
Maxis mirror after matching 392 source/config/lockfile inputs and all 852 output
hashes; provenance is retained and no fresh build is claimed.

The supported-mutation comparison completed all twelve cells on Minis using
Chromium `151.0.7922.34`: frozen preview `95fa0a3860` versus dev `4b5fb620b5`.
The same edit, reaction and delete controls produced these actual totals at
both desktop 1280 and phone 390:

| Loaded pages | Before history GETs | After detail GETs | Before decoded bytes | After decoded bytes |
| --- | --- | --- | --- | --- |
| 1 | 3 | 3 | 47,236 | 1,462 |
| 5 | 15 | 3 | 235,213 | 1,462 |
| 20 | 60 | 3 | 940,711 | 1,462 |

Before had zero detail GETs; after had zero history GETs. Decoded bytes are the
completed `response.body()` buffers. Chromium's separate reported response-body
sizes were 47,218 / 235,123 / 940,351 before and 1,444 after, with both raw fields
retained. Every passing cell checked saved content/reaction/tombstone, complete
loaded order, the unsent draft, body-free saved storage, viewport width and zero
page/console errors. These are controlled HTTP request/byte results, not real
PostgreSQL query counts or qualified latency/CPU improvements.

Baseline and five candidate cells used evaluator `d8ffa98e7f`; the final phone
cell used `7966aa6e84` with the bounded touch observer. Successful artifacts are
`supported-before-{1,5,20}`, `supported-after-{1,5}`, `supported-after-20`
(desktop), and `supported-after-20-phone-observed`. The two failed phone
attempts remain in `supported-after-20` and `supported-after-20-phone-repaired`.
`supported-comparison-summary.json` enumerates the twelve successful source,
mode, role and browser receipts; `supported-comparison-inputs.json` records the
server and artifact provenance. The originals and logs remain outside worktrees.

These completed measurements describe the isolated source above, where all
loaded rows were mounted. They remain immutable evidence for those revisions.

## Combined-source transcript verification

The F27 evaluators now adopt current main's `VirtualTranscript` and the existing
PERF-01 `transcript-probe.js` scroll owner. They do not equate cached history
with simultaneously mounted DOM rows. Preparation and every committed action
traverse the actual scroll element, wait for measured placement to settle and
require every expected message body to intersect the viewport. Every mounted
row must also have its exact saved text and a unique expected ID. An optional
immutable chronological ID reference checks both each mounted window's DOM and
physical order and the complete sequence first seen during scrolling. The
shared helper's default still requires all fixture bodies; there is no implicit
filter for missing, restricted or offscreen records.

The existing F27 fixture supplies the full reference for 1/5/20 pages. Only its
explicitly committed DELETE may exclude the oldest body's ID; every other body
must still render with exact text. The initial, edited and final deleted body
versions must be absent. At the start edge, one deletion tombstone
must occupy that position before the next visible message. Both history edges
are physically revealed after each traversal, and traversal/reveal may cause
zero additional history reads. Returned cursor coverage remains exact. Results
retain per-stage logical counts, ordered-ID and exact-text hashes, maximum
mounted count, oldest/latest IDs, explicit deletion exclusions, tombstone
placement and traversal read counts. A shrinking mounted window cannot satisfy
the reference by itself.

Initial preparation also awaits the real arrival acknowledgement and its
completed first-page unread-projection refresh before loading older cursors.
The initial GET and that second GET both remain visible in the fixture receipt,
with completed decoded/reported bytes. This arrival cost is retained for the
F15/F29 disposition; no body refresh or read-marker behavior is suppressed.
The first combined-source desktop/phone attempt at `4c07f82dc1` exposed the
missing receipt: arrival's second GET landed during traversal, failing its
strict zero-additional-read check before any mutation. Its logs and failure
screenshots remain in `current-4c07-messages-1`. Preparation now waits for the
actual responses, using the existing bounded geometry settling afterward;
the zero-additional-read traversal assertion is unchanged.

`messages.mjs` retains all four controls/events and its four-detail/zero-history
budget, and now checks its unsent draft after every stage. The supported-mutation
comparison retains explicit `PERF_08_READ_MODE` validation inside preparation,
all three controls, completed-response byte accounting and the separate frozen
baseline role. The root-review driver retains its independent actions, strict
errors/overflow/storage checks and five stage captures in each 5/20-page cell;
it shares only the physical reveal/coverage owner. No product behavior changes.

The existing 103-test admin gate remains intact. Its 1/5/20-page edit cases now
also assert exact cached row order and a nonzero root unread marker in history
and detail. Existing tests retain exact page parameters/meta, omitted optional
marker preservation, canonical reply/root counter equivalence, replacement and
retired-generation races. These are cache/API proofs; the browser transport
does not claim to seed or measure unread reply markers it does not project.

The normal Maxis admin gate at `b558c3f307` passed 103/103 tests with zero
failures/cancellations/skips, plus lint and typecheck: 32/32 tasks, 29 cached.
The eight focused test files and complete `admin/src` tree are unchanged at
the retained `4c07f82dc1` frontend; its separate PERF-01 evaluator strengthening
was also verified by that owner. The frontend answers HTTP 200 with Vite on
6065; API 6064 is deliberately stopped. These controlled HTTP captures supply
no backend, SQL or authority proof. The failed initial preparation above is
retained. The six four-action cells and six supported-mutation cells then passed
with evaluator `8f82c87ad1`, clean served product `4c07f82dc1`, and headless
Chromium `155.0.8059.40` on Maxis: 1/5/20 pages at both 1280 and 390 px.

| Actions in each cell | Detail GETs attempted / completed | Failed / pending / history GETs | Decoded / reported response-body bytes |
| --- | --- | --- | --- |
| Edit, reaction, lifecycle update, delete | 4 / 4 | 0 / 0 / 0 | 2,084 / 2,060 |
| Edit, reaction, delete | 3 / 3 | 0 / 0 / 0 | 1,462 / 1,444 |

Those totals are identical at every page count and width. Every stage physically
visited all 50/250/1,000 exact bodies in reference order, with only the committed
deleted body excluded afterward (49/249/999). Oldest/latest reachability,
returned cursors, zero traversal reads, the tombstone before message 2, draft
retention, body-free saved storage and zero page/console errors passed. Maximum
mounted message rows were 23 on desktop and 24 on phone at every scale; logical
history was preserved independently of that window. All twelve original final
PNGs were opened and inspected; the tombstone, following messages and unsent
draft render correctly. The parent's independent four-cell operation review is
separate and remains pending here.

The arrival receipt separately retains its two completed first-page GETs before
older-page preparation: 31,224 / 31,354 / 31,356 decoded bytes for 1/5/20-page
fixtures, respectively, on each width. It does not count those reads as removed
or replace the ordinary older-page loading cost. These are controlled fixture
bytes, not production API payload or PostgreSQL cost measurements. The previous
matched Chromium-151 frozen before/after comparison above remains separate;
no cross-browser improvement percentage is inferred from these new cells.

Raw results, request records, original PNGs and logs are retained on both hosts
under `current-8f82-messages-{1,5,20}` and
`current-8f82-supported-{1,5,20}`. `current-source-summary.json` records all twelve
receipts, stage hashes, mounted counts and original-file hashes; its SHA256 is
`95c6edf847d7c7bf1207cde6946c73ab16b8abc968b5242dd747201c18e4a5e4`.
The failed `current-4c07-messages-1` desktop/phone preparation artifacts and all
older failures remain untouched. No new browser runs begin while the parent
uses the retained frontend for independent review.

The parent's subsequent independent Chromium-151 four-cell run overlapped the
normal shell backend gate in this same Maxis worktree. That gate rewrote
`packages/schemas/dist` at `2026-10-16T23:04:59.992Z`; Vite logged page reloads
at 00:05:00 BST (23:05:00 UTC). The parent's five-page desktop external-stage
traversal missed the middle range between its reaction frame at 23:04:57.507 UTC
and failure frame at 23:05:10.054 UTC. This capture is contaminated by dependency
output writes despite unchanged Git product source. Both raw logs and the failed
browser evidence remain intact. The gate exited at 23:06:24.912 UTC, and no
further output writer may overlap the retained server's review. An unchanged
independent rerun after outputs stabilize must resolve that result; it does not
justify a product or traversal-oracle change.

Traversal work is part of correctness preparation/verification;
its CPU and elapsed time must not be presented as comparative latency evidence.
PERF-07 owns its presentation/recovery proof. Document-tree deltas remain held
until its board pilot is admitted and proven.
