# Remember production revocation protocol

Status: design for review, not built. Production learning was switched on on
10 November 2026 without it
([decisions](decisions.md#owner-decisions-recorded-on-10-november-2026)), so the
race described here is open in production.

The current asynchronous invalidation queue does not close the race between a
Nessie authorization check and Remember committing an admission. Retries also
make “60 seconds plus retry” an unbounded promise. A cache timeout or a second
check immediately before commit leaves the same race.

## Required ordering

A revocation and an admission need an authoritative, durable order. An admission
whose commit decision follows the relevant revocation must be refused. Work
authorized before that boundary may settle idempotently, but it must never
become readable or eligible again after revocation. The read boundary is separate
from the admission boundary and must also fail closed.

UOA remains the authority for people, organizations, teams and membership.
Nessie remains the authority for its content and source grants. Neither product
may introduce a durable copy of UOA identities, profiles or organization trees.
An opaque authorization reference is a protocol receipt, not a membership cache.

## Proposed commit protocol

1. Remember prepares an immutable proposal identified by request id, payload
   hash, bundle hash, source versions and the exact identity/cohort references.
   Preparation grants no eligibility or visibility.
2. Each source authority participates in a durable commit decision. Its decision
   is serialized with revocation of the referenced authority. UOA owns the
   membership decision; Nessie owns the content decision. A signed callback
   observed earlier in the request is insufficient.
3. A coordinator records one commit or abort decision for the exact prepared
   proposal. Remember applies only that decision, idempotently. A timeout cannot
   be treated as a commit, and an unresolved decision cannot be reassigned or
   silently retried as different work.
4. Revocation fences new decisions, then reconciles previously accepted work.
   A delayed application of an earlier decision remains behind the current read
   fence. Tombstones and negative lifecycle evidence dominate stale receipts.
5. Materialization checks every source and instruction dependency against the
   current authorities. It stamps the full source graph before releasing bytes.
   Pagination repeats authorization. An authority outage releases no linked
   memory, including through local mirrors, card caches or resumed checkpoints.

This is a distributed commit protocol, not an event-delivery guarantee. Before
implementation, agree the coordinator, the exact linearization point and the
authority APIs. A bounded lease alone is insufficient unless its issuer also
specifies how a transaction that outlives the lease is prevented from committing.
If UOA cannot provide the required membership ordering, production stays off.

## Recovery and acceptance evidence

Accepted input keeps its request id, source revision and idempotency key across
recovery. A reconciler resolves prepared work from the recorded decision;
operators do not delete or hand-edit it to clear a queue. Delivery delay, model
receipt, accepted work and committed outcome are reported separately.

The rollout gate must exercise revocation before preparation, between source
checks and decision, after decision but before application, and during a body
page or resumed run. It must also exercise authority outages, lost replies,
repeated delivery, stale positive receipts, dependency withdrawal and process
restart with unresolved preparation. Assertions must inspect committed state and
the bytes actually delivered. No paid model call is needed for these races.

Proceed to implementation and rollout only after the protocol and these gates
have been approved. The memory milestone's local learning and free inference
evals do not count as approval of the production revocation boundary.
