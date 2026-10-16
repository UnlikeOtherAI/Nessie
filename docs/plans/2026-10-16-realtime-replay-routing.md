# Replay authorization: review proposal

This PERF-07 design was admitted for source implementation after review. The
additive routing column, runtime writer/reader and shared API delivery seam are
implemented, together with the admitted calls-current-state bootstrap; execution
remains pending. It is not a board delta protocol.

## Audited behavior and the concrete failure

`publishWsEvent` persists the original `WsEventMessage` as `payload`, plus the
first channel and recipient scopes as columns. A large NOTIFY uses `ws-ref`;
the reference resolves to that same persisted message. Ref envelopes do not
replace stored payloads with content-free hints. `message.new` can carry a
200-character body preview.

Live delivery calls `shouldDeliverWsNotification`, per-connection scope gates
and the executor-status resource check. Hydration instead directly writes each
row. A private channel retained in a connection's original subscription can
therefore replay its stored previews after channel access is revoked and the
live gate would deny them. A LISTEN recovery is sufficient; no new subscription
or malicious client is required.

The recipient branch in the existing live predicate takes precedence over
channel/other scopes. Per-recipient `call.incoming` contains private caller,
channel and meeting information. Calls now add their typed resource decision
after the existing scope decision. This narrow repair is not a general change
to every recipient event's selected-team authority.

The proposed uniform fresh selected-team gate ahead of ordinary recipient
delivery is held for the canonical authority owner's organization-wide-team
disposition. No fallback or separate authority is added. Current live global
user hints retain their original route, and `kind: auth` remains independent.
Other user-only cross-valid-team publication ambiguity remains inherited. The
typed calls gate checks selected-team joined membership and actual invite/caller
facts for its three call event types. No claim is made that every raw user-scoped
SSE payload is properly team-bound, or that retained local membership substitutes
for the separately required fresh canonical UOA selected-team authority.

At the audited base, the shared gap handler invalidates React Query reads.
Incoming calls instead live in an SSE reducer: the provider only verifies a
ring it already knows over REST, so a generic gap does not discover an unknown
active invitation. The admitted calls bootstrap now reads exact current invites
after stream attachment and on a gap; source tests cover revisions, concurrent
snapshots and retirement. Real cold-zero/overflow/expiry and REST/SSE attach-race
execution remains required before calling recovery complete.

## Alternatives

| Alternative | Cost | Coverage and limit |
| --- | --- | --- |
| Recheck only producer-proven singleton-channel legacy rows; uncertain rows request one gap | No schema/storage change; reuse existing gates | A generic first-channel reconstruction is unsafe: the live predicate requires every original channel scope, while the row retains only the first. Each exception requires an actual historical producer contract. This still cannot recover reducer-owned active calls merely by invalidating queries. |
| Nullable original-routing column on the existing event row | One additive JSONB column, one internal versioned descriptor, no new index/table/revision store | New rows preserve the exact descriptor needed to reuse the complete existing live decision. Legacy/old-writer rows remain uncertain; their recovery and essential event compatibility still require explicit treatment. |

Routing metadata inside the existing payload JSON is **rejected**. An older
server selects that payload verbatim and serializes it onto SSE. An older
client stripping unknown fields does not prevent the server from transmitting
internal recipient, channel or team ids. No such payload change is implemented.

The independent source review also found an unsafe blanket cursor reset in
`13875b391`: truncation could replay the same first 5,000 events indefinitely.
`0a60448d6` retains progress for cap/transient gaps and adds a multi-reconnect
regression. `3671ce249` marks in-flight hydration dirty across LISTEN recovery,
serializes at most one catch-up read, and reconciles existing zero-position
connections. These source repairs are unexecuted; they do not close the routing
or reducer-owned active-call recovery questions.

## Admitted minimal column

Add one nullable `realtime_events.delivery_routing JSONB` column without a
default, backfill, index, new table or revision counter. Its internal descriptor
is versioned and contains original normalized `WsScope[]` only. It records
routing facts from publication, never current memberships, profiles, permission
answers or a UOA entitlement receipt. Retention remains the existing 24 hours.

Use one schema at the runtime transport owner. Unknown version, malformed
descriptor, unrecognized/dropped scope fields or absent routing remains
uncertain; no permissive reconstruction from message prose or guessed ids.
The original `type/event/data/ts` payload and all NOTIFY/ref compatibility
envelopes retain their wire shape. New readers keep routing outside `payload`;
every formatter serializes only the message. Old explicit SELECT/INSERT lists
ignore the new column entirely, so rolling old replicas cannot transmit it.

The existing ordered publication transaction writes message and routing in the
same INSERT, under its existing organization advisory lock. There is no extra
query, second transaction, lock or transport publication. Do not convert the
global id into a collection revision or change rowless publishers in this work.

Idempotency retains existing payload and audience-column checks. For a new row,
compare the original routing as a set: order and duplicate scopes do not change
intent, different/wider scopes must be rejected. An old NULL-routing row stays
NULL on conflict, even when a new writer retries it. Do not backfill historical
authority from retry input, rewrite the old payload, notify a second time, or
hand-edit a stuck publication to recover it. Old writers' `ON CONFLICT DO
NOTHING` similarly leave a new row's descriptor intact.

Migration is additive and immutable once committed, following
[build and release](../standards/build-and-release.md#migrations-are-immutable).
Roll forward by deploying the column before any reader/writer uses it; old
writers continue producing NULL safely during a rolling overlap. Existing
explicit queries remain valid. Any later repair is a new migration, never an
edit to the committed one. Migration
`20261016211500_realtime_original_delivery_routing` uses an explicit transaction
and a 5-second lock timeout. It has not been executed. Lock cost,
catalog-only behavior and old/new writer tests require real PostgreSQL proof.

Mixed-version functionality has two narrow compatibility paths in source:

- A new client recognizes only the old API's exact route-missing protocol receipt
  (`404`, `NOT_FOUND`, `Route GET:/api/calls/incoming not found`). It then verifies
  received call announcements through the existing channel and current-call
  routes. Full channel membership, including an explicit joined roster row for
  Clients rooms, and a current unexpired ringing invite are required. Resource
  404 and the known channel-resource 403 retire only the checked call; 401 and
  admission/unknown 403 retire the scope. No resource refusal starts another
  fallback. Partial reads reconcile only their checked
  call ids and present the fresh proof's body. This discovers no unknown call on
  an old API; the old server's gap-only discovery limitation remains.
- A new API accepts genuinely NULL-routing legacy call events only through
  the calls resource evaluator and `services/legacy-call-routing.ts`. The sole historical production publisher,
  `team-admin/call-realtime.ts`, proves separate singleton channel updates and
  singleton recipient incoming/invite updates. One current joined-channel read
  batches the typed call ids for each bounded hydration, requiring the selected
  team and the actual invite/caller. Original incoming facts must equal the
  current projection; terminal invite/call states must match current state and
  stable facts, with no future revision. The proof expires within the existing
  five-second bound. Original payloads and real ids are emitted only after the
  canonical delivery decision. Malformed/unknown-version descriptors never
  qualify as legacy, and no snapshot is written under a historical event id.

A refused cursor now sends its reset gap before bounded retained cold candidates,
freshly authorized by the same owner. This preserves the old name-only client's
current, unexpired call announcement after pruning. The 5,000-event cap remains;
an old client cannot discover an unknown active invitation beyond that cap by
REST, a preexisting limitation the new current-invites reader removes. The new
reader cannot change an old server's replay authorization. Old-server privacy,
central UOA admission, migration ordering and mixed-version runtime checks remain
explicit release dispositions. None is claimed passed from source inspection.

## Common delivery seam and verification obligations

The API delivery owner should expose one decision used by live delivery,
backlog and queued-live drain. Reuse the whole applicable existing scope and
executor resource checks, their connection-local freshness gates and canonical
authority collaborators. Pending events retain original routing too. Await the
ordered drain, account for events queued while checks await, and emit at most
one gap per hydration for uncertain coverage. Do not invent a delivered id
for a withheld row or label a gap as committed collection coverage.

The source now extracts the existing policy and connection-local gates into
`api/src/realtime/ws-delivery-authorization.ts`. Live, replay and pending user
events await that same decision, including the executor-resource check. The
user delivery owner serializes each live connection before asynchronous gates,
retains full original scopes in pending events, queues old-publisher idless
frames during hydration, and rechecks registration before a late write. The
auth control lane remains independent of queued content. Executor questions
use the same existing 5-second gate bound; no entitlement window is widened.

The calls-specific evaluator lives at `services/call-delivery-records.ts`, with
per-connection lifetime in `services/current-call-delivery.ts`. All typed
incoming/invite/banner events, including new-routing live and pending events,
pass it after the canonical scope/executor phase. It selects current calls
through the existing `buildMemberChannelWhere` predicate, preserving selected
team, organisation, explicit joined membership, deletion and dashboard rules.
Incoming facts must match the current projection and actual unexpired ringing
invite; invite transitions require the current target state and the actual
recipient or caller. Original facts are re-evaluated on every frame. Ordinary
channel banners remain available to joined non-invitees; only the NULL legacy
wrapper applies its stricter historical audience proof.

A hydration loads one batch of current records, correlating requested invite
subjects with their call ids instead of materializing a subject/call cross-product.
That batch expires within five seconds and is cleared in the hydration's
`finally`, including write failures. Expiry withholds further typed call rows
and requests one reconciliation gap, never N fallback queries or invented event
ids. Live delivery separately retains at most 128 current call records for five
seconds, removes idle metadata on expiry, and clears it on connection retirement.
Same-call in-flight reads are shared, with at most 128 distinct reads in flight;
newer revisions and uncovered invite subjects require a fresh projection. These
are resource records, not cached permissive verdicts or durable profile copies.
Actual same/distinct-call SQL, provider, serialization and expiry-crossing costs
still require execution and measurement.

The global calls attach/gap reader also verifies the exact locally presented
accepted or intent-opened call, which a ringing-only collection cannot prove.
A complete current ring reuses its proof; otherwise the existing joined-channel
and exact current-call reads verify that one presentation, permitting its actual
accepted invite. A resource refusal retires only that call. Active operation
receipts fence its delayed intents/actions, retain unrelated B, and prevent an
older read from invalidating operations begun after its receipt. There is no
per-call history cache, per-page read or poll. Newer live touches, presentation
replacement and account/team/connection retirement retain their existing fences.

`scannedEventId` is internal read progress only. Withheld rows never write an
SSE id, change `lastEventId`, or acknowledge applied client state. It prevents
repeat scans during recovery on one held connection. A new connection with no
subsequently delivered event can scan the same entirely withheld prefix again,
bounded to the page cap; no post-REST acknowledgement protocol is invented.
One coalesced gap requests current entitled state. This cannot promise that
every historical notification survives; reducer-owned current calls need the
admitted exact incoming-invites bootstrap as well.

Thread gaps now invoke their actual consumer's existing thinking/document
bootstraps and scoped message/reply invalidation. The source coalesces overlapping
gaps and fences retired streams. Neither that code nor the delivery regressions
has been executed yet. The authorization extraction follows an actual shared
authority/lifetime seam, not a physical-line-count split. Existing code-line
caps and owner checks still need ESLint execution.

Do not trade a replay leak for an authorization storm. Record predicate, DB
and provider-call counts for a 5,000-event same-scope replay and distinct-scope
cases. Preserve the existing freshness bound; do not lengthen it to make counts
look better. Use batching only through an established canonical authority owner.

Before acceptance prove revoked-channel privacy, unknown legacy rows, valid
recipient/global essentials, live auth/session revocation, current entitlements,
forged future resume, pending order and LISTEN recovery. Include an active call
whose announcement lands around bootstrap, not just query-backed lists. Exercise
old/new writer and reader combinations, unchanged wire payloads, normalization,
idempotent retries and refused widening. Real PostgreSQL/HTTP execution and
rendered checks remain pending; source inspection supplies no runtime pass.
