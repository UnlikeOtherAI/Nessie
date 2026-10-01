# Original notification producer commit

## Author intents and endpoint registration

`prepareOriginalNotificationIntents(tx, input)` is the fixed author-transaction
boundary for mentions, announcements, approvals, published documents and task
assignments. It accepts canonical parent IDs and candidate recipient IDs. It
returns `preparedRecipientUserIds` and `unavailableRecipientUserIds`; prepared
means queued metadata, never a delivered alert. The native producer derives the
original author, Team, parent revision and event identity, verifies private
parent access, and pins each successful registration. A task assignment's event
key must identify its actual locked assignment event. Role-only approvals still
require the recipient's independently fresh role before any content effect.

`bindOriginalNotificationEndpoint(tx, { endpointKind, endpointId })` follows
an actual successful web/native registration in that same original human
transaction. The result contains `registered: true`, the original endpoint ID
and kind, and native `selectionGeneration` and `handoffGeneration`. Callers
cannot submit a replacement SID, Team, family or client generation. This bind
does not grant cross-account opaque token transfer or bypass ownership proof.

Both boundaries use the privately occupied explicit Prisma transaction and its
genuine original AUTH admission. The fixed assertion is signed for that exact
backend, transaction, operation and input. No raw client, signer or generic
SQL callback is exposed. Ordinary control RPCs retain their separate restricted
logins. Missing endpoints do not borrow another session or block an otherwise
valid author write solely because delivery is unavailable.

`retireOriginalNotificationEndpoint(tx, { endpointKind, endpointId })` is the
fixed own unregister boundary. Its result carries `retired: true`, the exact
endpoint, native selection/handoff generations and `pushRegistrationVersion`.
The native issuance contract adds only `pushRegistrationVersion` to the
existing `own_session_protocol` projection: one globally ordered server value
is pinned permanently to the original SID and scope generation. The API must
stamp that value into its access token instead of using a session-local scope
generation as a global device ordering. Retirement issues a newer native
tombstone; the old session cannot remint itself to bypass it. These source
exports compile; the native ordering and unregister proof remains pending.

The API-facing source contract compiles against the shared DB/runtime graph.
The forward native intent/registration corrections and their real PostgreSQL
producer/consumer proof are pending. Compilation of these exports does not
prove delivery or authorize the existing author-side private alert writers.

## API adapters

Message creation and mandatory announcements prepare their closed intents with
the actual author transaction. `message-delivery` no longer emits
`alert.created` for prepared IDs. Task assignment and published knowledge use
the corresponding fixed parent-ID intents. Announcement subject receipts remain
separate; an independently admitted person's own first visit may materialize
their own eligible receipt, while a recipient login cannot borrow the author's
identity to enqueue a reminder.

`team-invite-alerts` writes only the current original human's selected-Team
attention. Its durable metadata contains the three stable external invitation
references; the bell resolves names and invitation details through verified
bounded UOA memory. Directory leaders and followers retain their own original
source across provider waits. Knowledge-share attention runs after the grant
commits, enters only the sealed independently renewed recipient callback, and
consumes the native dual-source commit gate before its recipient query/write.

`push-endpoint-lifecycle` binds only a successful actual own web/native endpoint
write in the same transaction. Native registration independently compares JWT
`pv` with the fixed original protocol before that write. Removal and browser
cap eviction call fixed retirement for actual own RLS-visible IDs; the API does
not duplicate native tombstone/deletion effects or allocate a serving counter.
The server returns native selection/handoff fields without accepting them in
bodies. Cross-account hidden-token transfer remains unproved and is not an
authority supplied by this binding.

These adapters require `prepare_original_notification_intents(jsonb)`,
`bind_original_notification_endpoint(jsonb)`,
`retire_original_notification_endpoint(jsonb)` and the strict three-field
original session protocol. Runtime facades are source prerequisites, not
installed SQL or producer/consumer proof. The genuine invitation/directory
regressions and corrected sender fixture remain mandatory test inputs; they
must run after native installation with the appropriate protected fixture.

## Original recipient foundation

Status: the AUTH221 foundation and DeepCRM recipient writer are implemented
with focused actual PostgreSQL proofs. Attention discovers its target through
the fixed metadata projection. Remaining production writers still need their
own audit and integration; this is not a release or provider-delivery proof.
Its home remains the existing private alerts and
notification delivery paths. This machine-only contract adds no UI.

The immutable lexical sequence is `20260930170044_original_notification_lineage`,
`20260930170045_original_notification_sources`,
`20260930170046_original_notification_execution`,
`20260930170050_original_notification_commit`, and
`20260930170060_original_notification_audience`. The compiler validates the
frozen canonical private-PA lineage, all 17 configured source families and all
23 compiled sweep targets; generated SQL is not a new attribution authority.

The current independently admitted recipient fixes which person and selected
Team owns a write. Fresh author checks before and after that callback do not
alone serialize author retirement against its eventual database commit.
DeepCRM notifications and API attention producers need one fixed dual-source
effect inside the actual recipient transaction.

## Pre-await original execution

Before AUTH212 begins any original job's recipient UOA refresh, the zero-input
native producer captures the actual queue claim, fence, original principal,
subject version, compiled topic and payload digest. A `run.execute` also retains
the canonical Run, Task, Agent ancestry, Thread, Channel, Project, bindings and
member cardinality. Only UUID references and execution gate metadata are stored;
no message, private profile, credential bytes or executor token is copied.

AUTH212 binds its receipt to that existing native origin. A capture made after
the external wait cannot populate the old receipt. The final recipient
transaction compares the same original parents and locks them, including their
foreign-key parent rows to serialize membership/binding cardinality. Rechecking
the canonical private lineage uses the retained author's scope inside a private
fixed-purpose projection; it never installs the author as the recipient's
content admission.

`readOriginalNotificationAttentionTarget()` takes zero arguments. Only the
genuine current `attention.dispatch` claim can discover its own persisted alert
ID, real Team and recipient ID. It returns metadata, never alert content or a
recipient admission. Ordinary author reads of the recipient's alert remain
closed.

## Original ledger

The input is the existing AUTH212 private family-use receipt `id` and `fence`,
retained inside `originalRecipients` and the active recipient callback. It is
not a caller-supplied author, recipient, Team, session or family tuple. AUTH212
already records the issuing original author control, exact recipient SID and
scope generation, subject/version, org/Team, family/generation and original
registered endpoint/selection generation. The recipient admission comes from
that receipt after a real UOA renewal and fresh membership checks.

The application consumer takes zero arguments. It uses that retained handle
only while the independently admitted original recipient callback is active,
inside its explicit restricted Prisma transaction. It cannot run in a separate
implicit transaction or return a new admission, signer, tuple or ordinary
database client. A copied projection, another author, a replacement recipient
session, or a different Team cannot enter this callback.

The scoped Prisma facade exposes `assertExplicitAdmittedTeamTransaction()` as
a zero-argument check of its private original callback unit. Implicit single
queries cannot establish that unit, and it expires when the callback ends. This
check exports no source, client, setter or transaction handle. It is a
prerequisite for the fixed consumer, not the dual-source SQL permit itself.

The fixed SQL consumer sees the actual installed recipient scope and this
opaque handle. Its private owner may read and lock only the source, session,
subject version, family epoch and registered selection metadata needed for
this check. It may not read content, profiles, encrypted credentials or raw
device tokens. Serving roles cannot inherit or assume that NOLOGIN owner.

It validates the original author source for its actual authority kind, the
exact recipient SID/generation and subject/version, consumed family receipt
and resulting epoch, endpoint registration, and the same active org/Team. A
configured source retains its actual original job claim, grant, source fence
and current canonical parent; a different job cannot adopt that authorizer.
Expiry uses the database clock after every lock wait. A new receipt, family,
session or selected Team is never substituted when an original pin is stale.

## Commit sequence

1. Re-admit the retained original author and independently admitted recipient;
   keep the originally captured roles and private audience. Remote membership
   and preference results must be rechecked after their real waits.
2. Enter the recipient's explicit content transaction. The zero-input consumer
   locks both original authority sources and registration metadata in a fixed
   order, then validates their exact generations and database-clock budget.
3. Perform the existing private alert, scoped publication and enqueue effects
   in that transaction. No author-frame write may be adopted by a recipient
   merely because both people belong to the organisation.
4. Recheck original live roles and the fixed SQL permit before commit. The
   permit is bound to the actual backend and transaction id; it cannot escape
   to another transaction or become a continuation capability. If retirement
   wins the lock race, all effects roll back; if the effect owns the source
   locks first, retirement waits for that transaction to finish.

After native source locks are held, the application rechecks only the captured
author and recipient UOA memberships through private branded callbacks. It does
not renew the job on another database connection while holding its source row
lock. Native checks on the occupied recipient connection verify the original
source and clocks before and after those real network waits. A deferred native
constraint repeats every original pin at COMMIT, including natural expiry after
the final application recheck.

Restrictive audience policies preserve the current user and real Team for alert
read/update/delete and private realtime effects. An organisation role or a
second session in another Team cannot read, mark or delete another recipient's
alert. Recipient-null realtime broadcasts retain their existing audience.

AUTH221 does not authorize a successor job, terminal MCP health delivery or
arbitrary content sharing. Those need their own exact source and private
audience. OS payloads remain generic and badges remain selected-Team scoped.

## Actual evidence and remaining delivery

Use genuine AUTH212 source capture and independent recipient admission with
restricted database roles. Prove normal own-Team delivery, same-human sibling
Team denial, private audience denial, copied-handle and other-author refusal,
and original author, recipient, family and endpoint retirement. Held effect
tests must observe the real lock wait and assert that no alert, publication or
queued job survived the failed commit. Also prove that a revocation attempting
the original source after the effect's final recheck cannot slip between that
check and commit. Direct serving SQL must reveal no private receipt, profile,
credential bytes or notification payload through this fixed purpose.

Source-only freshness tests and recipient rollback tests remain useful,
separate evidence; neither establishes the dual-source commit property.

The combined fixture through the committed original credential and historical
activation migrations plus these five exact AUTH221 drafts passed all five
closed serving/control catalogues. The uncached Turbo task
`test:notification-producer-isolation` passed 26 tests with zero skips; the
connected source/test compiler passed in the same seven-task run.

The actual positives cover independently admitted human, Agent credential,
Voice credential, interactive attention, configured private execution and a
scheduled sweep. Retirement of the original credential, configured source,
executor token or job claim leaves no recipient effect. Changed private owner,
Task parent, membership cardinality or queue payload cannot replace a captured
origin; a new member during the held original UOA refresh is also refused.
The native private binding itself refuses a change to another principal.

Observed row-lock races prove both orderings: revocation winning the lock leaves
zero alerts, outbox events and producer permits; a producer owning the original
locks commits before the waiting sender revocation. A receipt expiring after
the final application check rolls back every staged effect at native COMMIT.
These tests use controlled UOA responses and genuine AUTH/DISPATCH producers;
they do not prove every configured sweep variant, live push/provider delivery,
browser behavior, a terminal MCP health handoff or production deployment.

The production DeepCRM consumer and attention target integration pass 20 tests
with zero skips on the committed-only 537-migration fixture, with the connected
source/test compiler in 20 Turbo tasks. Attention title, recipient badge and
retained content fingerprints remain reachable through the original job. The
DeepCRM producer uses its actual recipient transaction: an original UOA role
change during the held post-INSERT recheck rolls back the alert; actual SID,
generation and author-receipt mutations observe the producer lock, then commit
only after the producer has committed its own alert. This proves the occupied
native lock ordering, not every notification writer or external delivery.

With the private projection-purpose migration applied, the connected worker
declaration build and source/test type checks pass all 62 selected Turbo tasks.
The controlled SDK provider cohort passes 12 actual PostgreSQL assertions,
and the MCP execution cohort passes 11, with zero skips. These include held
provider responses and the same original execution surviving its ordinary
request wrapper's expiry. The fixture preserves the first teardown failure
instead of replacing it with a later dependent-row cleanup error. This
checkpoint used the committed foundation plus the exact projection-purpose
migration bytes; a new full lexical fixture remains a separate verification.

Before release, repeat the combined proof from committed migration bytes,
integrate the fixed consumer into every production recipient writer, and verify
the actual attention pipeline. Final source capture and original registration
selection fences remain required at delivery; a successful foundation test
does not authorize a later recipient/session substitution.
