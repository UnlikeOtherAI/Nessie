# Original private-session custody

Computer use and administration are product grants. They never establish who
owns a private coding session, its terminal output, input, bridge or provider
context. The existing Computers Sessions tab, Dev viewer and private-agent
tools remain the owning surfaces and doorways; this change adds no UI.

## Bridge target correction in progress

Recovery on Maxis uses the exclusive `t3-8c00bf26` checkout and private/public
`t3/t03c-session-custody` branches. All 12 private and 15 public snapshot files
matched the preserved manifest's byte counts and SHA-256 values before copying.
The failed checkout and recovery snapshot remain untouched. Draft migration
`04000` is still uncommitted pending qualification.

The in-progress finite authority route now covers command execution/publication,
captured viewer requester leases and actual action origins. Viewer requests
record stable requester references, their deadline and original exact session
selection; they do not store UOA profiles or grant control. Final frame intake
reconsumes the same lease. Command results are checked before persistence and
again before worker delivery; bound command image sidecars are refused.

Nessie must expose exactly the same sessions in exactly the same ordering as
T3 on each individual machine. The managed-only selection is not catalog parity.
Legacy admission gaps remain unresolved work, never permission to claim a
silently filtered catalog complete. Importer and parity harness work remain
outside this custody implementation.

The independent [T03C source review](../reviews/2026-11-08-t03c-original-custody-source-review.md)
found that computer-generation checks still allowed the MCP bridge to read
unknown external or same-key managed history. Raw results were persisted before
the start-only admission hook. The cutover remains blocked on that boundary.

Public checkpoint `f5462b8ac8f3c2c359ac1f3bfcc2d7cc608e32d2` on the isolated
`t3/original-session-target-authority` branch defines strict managed-start
evidence and bounded operation/purpose scopes. It is not the private gitlink or
a qualified runtime. The authenticated claim source names an actual accepted
enrollment/code pairing and machine key; legacy/missing references cannot select
unbound compatibility. Private source now derives that reference from actual
accepted rows. The public bridge independently reads its persisted claim source
and actual immutable new managed-start metadata. Its retained start journal
handles uncertain/raced retries without retargeting history or restarting hosts.

The protocol carries exact executor/generation/namespace/command/operation,
read/control purpose, connection/revision, filter, up to 32 duplicate-free
admitted identities and a maximum 30-second lifetime. The structural evidence
digest is not a MAC or bearer permission. Fresh canonical DB admission and
original custody remain necessary. Private stamping/delivery, result/sidecar
publication, viewer leases and complete actual public/private regressions are
still pending; source syntax checks do not qualify this checkpoint.

## Original evidence and current admission

`executor-manage` prepares an `OriginalOwnerReceipt` with an explicit `read` or
`control` purpose and consumes that purpose again at a protected boundary.
Private class fields bind the current admitted actor,
executor, original generation, UUID and exact subject, local/external org/team,
current custody reference, authorization revision and connection epoch. JSON
cannot carry the receipt. A persisted binding or command stores references,
never the class instance. Daemon delivery prepares current generic admission
from the captured command source, then freshly prepares/consumes owner authority.

Both pairing writers establish `ExecutorPrivateSessionOwner` in the original
pairing transaction. Its immutable evidence is the accepted generation,
executor, original UUID/subject and org/team references, original assurance ID,
custody metadata digest and acceptance time. It contains no UOA profile,
membership, session or token bytes. The assurance ID names the existing custody
authority; the historical digest proves scope, not current permission.
Read ownership requires fresh admission for the exact original human and selected
team. A second phone/browser credential A1 can read A's admitted history without
replacing pairing credential A0. Expiry or collection of A0's credential row does
not erase immutable historical ownership. Control separately requires live
original execution custody; this checkpoint accepts its actual current carrier,
not a read receipt or an unrelated login. The native personal principal/holder
gate remains independent. Renewal below is a third boundary: finding A0 live
elsewhere cannot renew custody for a new login.

User, team and assurance references deliberately have no cascading foreign key
into this evidence. Missing human/team references deny; credential availability
separately gates control and renewal. Subject, org/team placement and
original custody-scope changes permanently invalidate it. Recreating a team
under the same external ID, restoring a subject, or regranting computer Admin
does not clear that stamp or retarget the original generation. Executor removal
retains its normal soft-delete behavior. A new pairing creates a separate
executor/generation and retains the earlier history and namespace keys.

## Session association is not inventory

`ExecutorPrivateSessionAdmission` names one executor/session/generation and
owner key, a unique accepted command ID and a digest of structural acceptance
metadata. The digest does not contain prompt/secret bytes or their hashes.
The current producer accepts the real `session_start` command/result path:
the command must carry the original binding generation, complete successfully,
remain uncancelled and name the exact reviewed bridge and bound owner. Its
result supplies the new managed session ID. Its original owner receipt is
consumed again before the association commits.

Signed inventory remains observation only. Neither inventory insertion nor a
newly seen native session can create an association. Reports do not stamp the
current pairing generation onto history. IDs, owner keys, native aliases,
paths and existing retained rows are not rewritten. Unknown bound sessions
remain unavailable even to the current pairing UUID. Existing bound executors
without original owner evidence receive no migration backfill. Their pairing
owner can explicitly confirm the computer to enroll a new generation for future
managed starts, provided the captured subject, organisation and team match the
fresh UOA admission. This operation records the current custody and an audit
entry. It neither associates nor grants access to retained history, and an
existing or invalidated generation cannot be replaced this way. A missing or
mismatched captured subject still refuses enrollment.

The additive `20261112231000_executor_future_session_owner` migration permits
this enrollment while legacy observation rows remain present. It preserves the
exact pairing-evidence checks and immutable generation rule. Existing session
admission and source guards still refuse adopting those observations.

`ExecutorHostSession.firstObservedAt` is a nullable database-clock INSERT time with
no migration default or backfill. It can only reject an old/unknown row during
start-result association; it supplies no original human authority. Daemon
`reportedAt` is never ordering evidence. The accepted unique start command/result
and exact owner-generation receipt remain necessary even for a new observation.
An identical accepted association is idempotent; a conflicting session or command
association fails instead of silently reporting acceptance.

Native/external history still needs an actual owner-specific import/association
producer from T04/T05. Its source, original custody and native history must be
proven together. This checkpoint supplies no adoption API and does not establish
the all-retained-session goal. A generation or first observation alone cannot
close that dependency. Genuine unbound local installations retain their existing
UUID, selected-team and membership semantics; switching an install to bound
mode cannot use that local branch.

## Explicit renewal and read shares

Owner confirmation first requires the immutable original evidence and exact
current UUID/subject/org/team. It admits the caller's live original assurance,
or a live admitted replacement in the same non-null exact custody family and
connection, with the same accepted scope and client domain. An unrelated fresh
same-subject login is insufficient. Confirmation audits the accepted transition
and updates only the current custody reference; it never changes the generation
or history. Cross-subject, unknown, invalidated or unproven continuity reports
the existing verification-required error. A retired proof is never spent.
A newer current UOA token epoch exposes owner confirmation even while the old
proof is live; explicit confirmation replaces only the proven current carrier.
The HTTP endpoint checks this continuity even when the captured proof is still
live and confirmation would make no change; an unrelated phone cannot receive
a successful confirmation through that no-op path.

Explicit session output shares pin recipient UUID/subject, grantor UUID/subject,
selected local team and original admitted session generation. Fresh canonical
target roster admission and exact reference locks apply when granting or
regranting. Unknown legacy shares are not backfilled. Subject/team changes
permanently invalidate existing grants; an explicit owner-authorized regrant
is required. Read shares never imply input, further sharing, bridge access or
Close, including when a recipient's UUID equals a former pairing UUID.

## Withdrawal and verification

Bound private operation grants use the current subject-pinned product Admin
assignment and fresh UOA admission. They do not require an
`organization_members` mirror. The additive migration replaces the old
operation-grant trigger for that private branch; local installations retain
their membership check.

Final command-result reads reconsume the captured caller and original scope
under executor and command locks. A changed connection epoch, withdrawn
custody, cancellation or missing retained command scope withholds the result,
even when its receipt was already acknowledged.

The additive correction uses existing authorization revisions/connection epochs,
command cancellation, ended conversation leases, stopped control-plane sessions
and durable coding-session close requests. SQL invalidation performs those
effects rather than merely denying future lookups. System withdrawal is
separate from human Close and still works after the former owner loses admission.
Scope changes to a renewed current carrier fence accepted work independently of
the original evidence row; they do not relabel that historical owner.
The daemon's signed poll/reconnect observes the fence. A close request or stopped
database status is not proof of native/provider exit; later daemon observation
and actual installed-host checks establish that separately.

The cutover requires a non-rolling drain of previous API/worker and live holders;
older readers/writers ignore generation/subject fences or can replace pairing
identity. No deployment is authorized by this work. Existing migrations through
`20261108003000_executor_private_assignment_subject_authority` remain immutable.
The new correction has no evidence backfill.

The private PostgreSQL gate and worker gate passed on Maxis, including
prepared-target restoration and reference contention. API/upgrade, final-source
checks and installed host qualification remain pending. Exact counts,
revisions and limitations are recorded in [T03C qualification](../reviews/2026-11-08-t03c-custody-recovery-qualification.md).
The historical T03B pure probe keeps its original revision and is not repair
acceptance. See [focused gates](../testing/executor-focused-gates.md).

Current mobile control accepts the actual accepted execution-custody carrier.
T05/T08 must supply a separately prepared/consumed original host/delegation
authority for A1 actions: immutable owner generation and original executor/key,
original live assurance/delegation scope, current native holder/connection
generation, fresh same-owner A1 admission, and an action-bound consume under
delivery locks. A1 must never replace A0 merely by being a fresh same-subject
login. That missing integration prevents a mobile input parity claim here.
