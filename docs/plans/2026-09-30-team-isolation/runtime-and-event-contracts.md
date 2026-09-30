# Scoped runtime and event delivery contracts

These planning contracts choose concrete event and worker paths. The API
broker manifest owns callable discovery/claim permissions and the database
manifest owns their exact relationship/projection constraints. This document
owns execution and delivery after that bounded discovery. No product runtime
uses an unrestricted content connection.

## Claim, admit, hydrate, execute

Content queue producers run inside an admitted team scope. `enqueueQueueJob`
persists exact org/team plus its approved source/authorizer reference, and its
payload references must agree with that scope. Queue idempotency is unique per
org/team/topic/key. A payload's own `teamId` cannot override the persisted owner.
No ordinary producer creates an ownerless job.

`PgQueueProvider` claims only through the fixed claim broker. The returned
metadata names job ID, topic, exact org/team, attempt/fence and lease deadline;
it contains no payload, error text, credentials, source names or message text.
Claim renewal and ack/nack compare the same fence and active lease, preserving
the existing attempt fence and retry-budget behavior. A losing claimant cannot
extend or settle a successor's job. Drain and abandoned-claim signals retain
their existing lifecycle meanings.

Before hydration the dispatcher obtains the broker's approved authority
reference, freshly admits its exact real team, and installs the immutable scope
with `withAdmittedTeamScope`. The scoped queue read verifies the persisted claim
fence/lease and approved source lineage. Only then does the existing topic
schema parse the content payload and invoke its handler. Every database
operation uses a fresh transaction-bound assertion under that admitted scope.
Lease replacement, revocation, wrong source/team or absent proof refuses
hydration/execution; it never reruns the handler under an org-wide service role.
Renewed background admission performs a fresh authority check, not a result
cache from another request. Retries, resumes, child runs and checkpoints retain
the persisted source owner/authorizer and obtain a new fenced claim.

Existing deployment-wide maintenance topics are converted to fixed broker
ticks: they enumerate approved opaque org/team/item/lease metadata and enqueue
or execute one scoped continuation per owner. They do not wrap an arbitrary
handler in a privileged context. The immutable topic/broker registry distinguishes
control-only work (for example registry descriptors and auth expiry) from
content continuations. Unknown topics or polymorphic sources are refused. API
local startup reconciliation follows the same rule; offline lineage backfill
is removed from serving startup and uses the migration lane.

Detached timers and callbacks begin without inherited request ALS. They enter
only the scope obtained from their current approved claim; captured request
scope cannot become the authority for a later sweep. After network/model work,
database persistence and external delivery recheck authority and the current
claim/destination fence. Scope is never installed for the entire worker process.

## Only references travel through PostgreSQL NOTIFY

All content-bearing events, including currently rowless document operations,
spreadsheet operations, thinking and presence, are persisted through a scoped
transaction before announcement. Reuse `RealtimeEvent` for the transient lanes
and `ThreadStreamEvent` for the existing durable thread lane. Add an explicit
delivery-kind/replay discriminator and `expiresAt` for transient rows; do not
create a second event transport. Strict kind-specific schemas validate payload
and structural source references before persistence.

The shared NOTIFY envelope has exactly version, opaque event ID, org ID and real
team ID, plus the structural storage-lane discriminator needed to find the row.
It never contains text, event payload, tool input, document cells, presence
labels, session capabilities, source names or an org-wide user audience. The
publisher uses the pinned native pg transaction; insertion and announcement
commit together. Its advisory-lock ordering and idempotency keys include the
real team.

The listener passes metadata to the hub without hydrating globally. The hub
matches each subscriber's immutable org/team and generation, then resolves the
row inside that subscriber's admitted scope. Existing channel, private-home,
resource and disclosure checks remain additional conditions before fanout.
Recipient-user equality or an org-admin role never skips the team check. An
unknown lane, wrong tuple, expired row or retired connection yields no event.
Executor listeners similarly use their pinned team credential, not an org-only
socket or a generic service principal.

Transient events expire after 60 seconds and are excluded from durable replay.
They preserve the existing live-only behavior: a missed/expired document or
sheet event recovers through its current bootstrap/read path, and presence
through its bounded refresh. The bounded prune broker enumerates expired
opaque IDs/owners only; deletion executes inside each team's scope. An auth
cleanup role does not receive payload SELECT permission for pruning.

Durable reconnect/backlog queries require org/team, recipient/channel authority
and their scoped cursor. `Last-Event-ID`, listener recovery and user fanout
cannot retrieve a sibling-team row. A notification racing a team switch is
discarded by both server subscription generation and client context generation,
before hydration/painting where possible and always before applying its result.

## Storage, push and capability delivery

Protected file/thumbnail/archive/range responses stream through the existing
authenticated API gateway under the exact current scope; they do not return a
storage bearer URL. Team-context blob caches are retired on switch. Old issued
storage capabilities are recorded and expired/drained before the rollout claims
enforcement. The operator migration preserves bytes and proven ownership;
neither a public-avatar shortcut nor a matching content hash admits a sibling
attachment.

A push installation has one verified selected org/team plus selection generation.
Its badge counts only that team's unread messages/alerts. The claim references
exact source, destination and generation; the dispatcher rechecks all three
before submission. OS-visible text is generic and contains no product/resource
content. Device handling discards stale generations and hydrates details only
after matching current verified scope. An opaque deep-link destination can
request the existing authorized team switch but cannot paint under the old
selection. Presence/device discovery does not aggregate sibling-team computers.

Provider callbacks, OAuth continuations, voice transcript retries and external
handoff receipts resolve their original purpose/subject/org/team capability,
then enter that exact scope. A callback arriving while B is selected cannot
finish an A operation in B or consume B credentials. In-process browser/CDP
caches include immutable scope/session provenance and refuse mismatched reuse;
the bounded control-gesture transaction preserves the latest browser lock and
postcommit origin-gate receipt behavior.

## Required evidence

Record real restricted-Postgres tests for fenced claim replacement, no-scope
payload reads, wrong-owner payload/source references, resume and per-team
idempotency. Subscribe with A, B, dual-member and org-admin identities; prove
the NOTIFY wire contains references only and that hydration/replay/recipient
shortcuts cannot deliver the opposite sentinel. Include transient expiry and
bootstrap recovery, dropped-listener catch-up, cancelled-old-client responses,
push-generation races, file range requests and late OAuth/voice callbacks.
Replay and delivery tests exercise actual pg connections and API handlers;
intercepted browser responses alone are insufficient.
