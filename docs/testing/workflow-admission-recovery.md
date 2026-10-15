# Workflow admission and approval recovery

Use an exclusive migrated database, `TZ=UTC`, and the deterministic hosted test
encryption ring documented in the testing standard. Run:

```sh
pnpm exec turbo run test:workflow-recovery \
  --filter=@nessie/api --filter=@nessie/worker \
  --filter=@nessie/team-admin --filter=@nessie/knowledge --concurrency=1
```

The API leg follows the worker leg on the same database. Both task definitions
explicitly pass the database and encryption variables; database skips are not a
successful verification. No browser or native build is included: these changes
alter server admission and recovery behind the existing surfaces.
For an approval-fixture-only correction after that gate, run
`pnpm exec turbo run test:approval-effect-recovery --filter=@nessie/api --concurrency=1`
with the same environment. It keeps prerequisite builds and uncached database
coverage while avoiding repeated unchanged workflow/knowledge legs.

The gate covers selected-team installation/run/step mutations, trigger creation
and scheduled listings, manual trigger overlap, simultaneous starts, pending
capacity, queued release after interrupted terminalization, malformed historical
release jobs, starter identity on operator continuation, checkpoint replay after
a lost approval-delivery lease, exact publication versus a real concurrent draft
writer, same-version publication replay, document/spreadsheet version writers,
and waiting for active maintenance during shutdown. It also checks that an older
missing-proof queued run cannot block a later eligible run, that claim failures
are isolated per approval intent, and that recovery cannot stop the expiry
timer.

## Human flows and intended behavior

Workflow installation and run controls retain their existing doorways in
Workflows and the workflow run detail. A team owner may manage only the selected
team's installations and schedules. Retargeting to another team's channel is
refused just as retargeting to an unavailable channel is refused. Same-team
controls retain their responses and capabilities.

Manual starts, trigger fires and retries all follow the configured overlap
policy. Pending work with an execute intent now consumes capacity immediately;
the durable admission timestamp, rather than a caller-written retry reason,
defines that reservation. Historical execute jobs backfill the timestamp and
an enqueue trigger preserves reservations during a rolling upgrade.
queued work waits for a release. Retry history records the operator, while
execution keeps the original starter's captured authority. Skip and unblock
continue that same execution rather than borrowing the operator's identity.

Approval cards remain the decision doorway. The resolution write stores the
effect's actor context and unfinished delivery state atomically. Delivery runs
inline for ordinary immediate feedback and is retried by maintenance after
transient failure or an expired five-minute lease. A busy thread leaves the
effect unfinished rather than declaring completion. Checkpoint consumption and
same-version publication make replay safe. Draft saves and publication share a
page row lock; a concurrent edit may wait for publication, and an already newer
draft causes a publication conflict rather than publishing unapproved content.

Missing historical workflow proof receives an explicit retry deadline.
Never-tried ready work is ordered before known proof gaps, even at a retry
deadline, so a legacy backlog beyond one scan batch continues making progress.
A newly authorized proof must clear its retry deadline to rejoin ready FIFO
work.
Eligible ready work retains FIFO order; postponed proof gaps do not block it.
Approval
expiry and publication cleanup have an independent timer and cluster lock from
workflow/effect recovery, and an individual effect claim/read failure does not
stop the rest of its batch.
Approval intents use the same never-tried-first ordering: a fifty-record legacy
failure backlog cannot hide a later valid intent at the real sixty-second ticks.

The shutdown barrier stops new timer ticks and waits for active maintenance
bodies before the hub/pool and Prisma close. The existing server shutdown
deadline still bounds a wedged operation.

## Historical recovery and remaining proof gaps

The forward migration recovers execution authority from server-authored queue
payloads only when the actor and organization match the durable starter, and
propagates that authority to retry descendants. Unattended installation-owned
service runs can be reconstructed from their structural service identity.
Malformed release jobs are repaired and reannounced without deleting work;
valid dead jobs retain their failure semantics. Maintenance releases withheld
runs after an interrupted terminal transition and retries old identity-mismatch
failures only when they have no materialized steps, so it cannot replay
completed
workflow effects. This new admission rechecks the original actor against live
UOA team membership and roles, or current local membership, and captures those
current roles without substituting an operator or stored identity.

Admissions capture the actual requester separately from execution authority.
Retry recovery rechecks both original execution authority and the actual
requester's current administration within that same selected team. On fresh
upgrades the new requester migration precedes the already committed execution
repair and preserves old queue provenance before it is rewritten. On databases
where that repair already ran, overwritten requester proof stays unavailable;
the starter cannot stand in for the requester. The migration tests execute both
orders against isolated PostgreSQL relations, including old-writer enqueues.

Ordinary parked tool approvals and unfinished publication decisions are given
durable replay intents by the migration. Historical DeepCRM decisions did not
capture the actual presser's UOA identity reference. Historical human runs that
were withheld before ever having a queue payload may likewise have no captured
execution authority. Neither proof can be invented. These records stay intact
and diagnosable; unavailable authority does not prevent cancelling the active
run. Repair requires a trustworthy historical proof source or a deliberately
authorized product recovery flow; this patch does not substitute another human
or a service identity.

## Audit dispositions pending integration

The master checklist is owned by the orchestrator. These issue entries remain
unchecked here until integration and verification are recorded there.

- [ ] N-12: canonical selected-team predicates applied to workflow mutations and
  installation channel writes.
- [ ] N-13: scheduled workflow listing uses the canonical installation team
  predicate.
- [ ] N-14: decisions durably schedule retryable effects; historical missing
  DeepCRM presser proof remains a blocker.
- [ ] N-15: provider exact-version contract and writer/publication row lock
  close the approval race.
- [ ] N-16: queued releases and malformed-job recovery use captured starter
  context; legacy absent human proof remains a blocker.
- [ ] N-17: retries and operator continuations preserve execution identity
  separately from operator attribution.
- [ ] N-18: admitted pending work reserves concurrency capacity under the
  installation lock.
- [ ] N-19: manual workflow trigger dispatch uses the shared overlap admission.
- [ ] N-39: agent, dashboard and knowledge route responsibilities are split;
  their unrestricted exemptions are removed and the lint policy is capped.
  Cap checks pass 4/4, API build 36/36 and focused route gate 45/45 without skips.
  Canonical tracker completion remains the orchestrator's integration step. See
  [route size boundaries](../standards/route-size-boundaries.md).
- [ ] N-41: source-confirmed timer-only shutdown replaced by an awaited
  active-sweep barrier.

Queue starvation belongs to N-16, approval failure isolation to N-14, and the
maintenance shutdown barrier to N-41. N-42 concerns app-connection recovery
and is tracked separately by its owner.

## Validation record

Validation runs on Windows Maxis with bounded sequential compilers and focused
tests. PostgreSQL runs in the existing Fedora `liveness-pg` service, in the
exclusive `nessie_audit_workflow_20261014` database through a private loopback
SSH
tunnel. No existing database or role was reset. At `b7b1b1a9d`, Prisma
generation
and all 606 migrations passed; API/worker dependency compilation passed 36/36
(30 cached). The uncached gate passed knowledge 15/15 and worker 19/19, with no
skips. API passed 92/93 with no skips; the sole failure was a newly added
backlog
fixture missing required continuation fields. After correcting only that
fixture,
the narrow approval gate passed 12/12 at `773d0fdce`, with no skips and all 35
prerequisite builds cached. This covers the corrected fifty-intent real-tick
backlog case. These are separate run results, not a claim of a rerun of the
unchanged full gate. Changed-source ESLint, test discovery and whitespace
passed.

The API gate also covers [document creation and move
recovery](knowledge-creation-recovery.md).
Historical fresh/already-repaired migration orders, requester revocation and
selected-team proof, queued backlog beyond one batch, pending reservation text
spoofing, same-version publication, owner deletion during policy wait, receipt
GET/POST commit/rollback barriers and active maintenance shutdown all passed.
No UI or native code changed in this tranche; browser/native verification and
the final integrated PR remain the owning orchestrator's work.
