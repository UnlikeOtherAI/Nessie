# Native Finance commit authority fences

This machine-only change closes the database policy/run/tool read-to-commit race in
`executeFinanceNativeMutation`. It enables no Finance route, agent tool, issuance,
payment, customer message or public sharing. Source readiness remains separate from
permission, legal evidence, retention and protected output. No acceptance box changes.

## Contract and ordering

`PreparedFinanceNativeAccess.lockForCommit(tx): Promise<void>` retains the exact
prepared original, selected organisation/team, sponsor, requirement and run ID.
It is internal transaction infrastructure, never a request flag or an authority
carrier. Caller changes to actor/runtime routing after preparation cannot change
the locked records. It grants nothing: `consume(tx)` still performs canonical
human, pilot, policy, run and tool admission after every lock wait and before effects
and commit. No UOA network preparation moves under locks.

The kernel keeps its existing draft/scope/ledger lock order, then calls
`lockForCommit` before its first in-transaction authority consumption, including
bootstrap and replay. The exported internal implementation is
`lockFinanceNativeCommitAuthority(tx, original, scope, runId?)` in
[finance-native-commit-fence.ts](../../api/src/services/finance-native-commit-fence.ts).
Its scope is `{organizationId, teamId, sponsorUserId, requirement}`.
Direct consumers must use the prepared closure, not reconstruct its inputs.

The shared advisory key is the PostgreSQL hash of
`finance-native-policy:<organisation UUID>:<native resource>:<action>`.
Native transactions share this key; policy writers take it exclusively until
transaction settlement. Its organisation/resource/action boundary covers a new
organisation/team/user/agent deny even when that deny has no existing row to lock.
Different resources/actions remain independent. There is no global table lock.

The additive SQL candidate installs the same protocol on every PolicyRule and
PolicyBinding INSERT, UPDATE and DELETE, including canonical API, worker and raw
Prisma paths. Rule moves lock old and new keys in numeric order. Binding changes
first lock their parent rule rows before deriving both keys, preventing a concurrent
parent move from leaving a stale key. Cascading binding deletions are covered by
the already fenced rule deletion. No policy CRUD copy, grant seed, caller bypass
or identity/membership store is introduced.

The effect transaction also holds FOR SHARE locks on its organisation, sponsor,
team and referenced project rows; an unbound install additionally pins its existing
local memberships. For delegated execution it pins the original channel, thread,
agent and run plus their scope projects. Canonical UPDATE/DELETE row locks already
conflict: run cancellation/pause/status changes and tool-policy mutations therefore
serialize without separate opt-in calls. The existing human-authority consumer
holds the exact UOA custody row FOR SHARE and keeps its bounded original freshness
and expiry checks. These locks do not replace UOA or claim instantaneous knowledge
of remote changes outside its admitted freshness window.

After any wait the next READ COMMITTED consumption sees the winner's committed
state. A revocation that wins refuses before effects; a native transaction that
wins keeps its authority rows and policy key stable through commit. A deadlock or
transaction timeout aborts; it never grants access or establishes non-acceptance.
Use the existing exact-key reconciliation. No automatic replacement attempt or
fresh successor authority is attached to the held operation.

Protected delivery rechecks independently after commit. A later revocation may
refuse a response while the original receipt/event remains accepted. A fresh
permitted recovery read observes that immutable receipt. Fencing never manufactures
an agent source receipt, sink, destination consent or a view prerequisite.

## Candidate and parent wiring

[20261108-native-commit-fences.sql](../plans/2026-11-07-clients-finance/migration-candidates/20261108-native-commit-fences.sql)
is an unapplied, unaccepted candidate. Apply its complete bytes transactionally on
the parent's isolated Maxis database alongside the corrected initial, native-policy
and core-evidence candidates. The kernel calls the candidate-defined function, so
an absent installation fails closed. Only the parent may install verified SQL in a
new canonical migration. Existing failed savepoint history remains untouched.

No shared package, barrel, Turbo, CI or central catalog wiring changed here. Parent
must register `test:finance-native-commit-fences` for `@nessie/api`, selecting
`test/finance-native-commit-fence*-db.test.ts`, with the normal dependency builds,
DATABASE_URL passthrough and uncached database execution. Add its catalog entry in
`docs/testing/focused-gates/clients-finance.md`; update the native-access/core guide
signposts for `lockForCommit`. Existing native-core/access/disclosure gates remain
required regressions. No locale registration or UI/native build is needed.

## Authored evaluations and actual limits

The kernel suite uses the real issuer configuration kernel and canonical human
admission. Its transport wrapper pauses after the complete transaction callback,
including the final consumption, before PostgreSQL commits. A second connection's
`pg_blocking_pids` proves actual lock overlap. Both mutation/effect orderings cover
new denies, rule and binding deletion, conditional policy, rule moves, new deny
bindings and reparented bindings. It checks accepted receipt retention, refusal at
delivery, fresh view recovery, writer-first wait/reread and rollback release.

The runtime suite consumes actual app-owned UOA receipts and persisted delegated
runs for both agent actors and human actors invoking an agent. It probes cancellation,
pause, terminal status, the canonical tool-policy mutator, agent/channel deletion,
pilot withdrawal, custody revocation, new agent denies and agent-binding deletion
at the final-read barrier. The probe changes a test project field; it is explicitly
not a native financial writer or unsupported agent-output substitute. It also covers
shared holders, independent policy keys, original routing capture, forged JSON
carrier refusal, absent source-delivery refusal and absence of UOA membership copies.
Actual agent financial receipt delivery still requires the owner's supported source
variants and integrated end-to-end verification.

All authored package/database evaluations remain UNEXECUTED by this worker. Minis
permits bounded source syntax, exact-config ESLint and isolated source QA only.
The parent owns Maxis compilation, candidate application/drift verification and
execution through Turbo with an exclusive migrated `clients_finance` DATABASE_URL,
TZ=UTC and the existing test encryption ring. No database, browser, server, build,
install, native package or live financial result is claimed here.

## Worker source review

On Minis, Node 24.17.0 / TypeScript 5.9.3 syntax transformation reported zero
diagnostics for all six changed TypeScript files. ESLint 10.2.0 used this worktree's
exact rule configuration with the existing installed dependencies and no cache/fix;
all six files passed with zero errors and warnings. Git whitespace validation passed.
Every owned code file remains below 500 lines. These are source checks, not semantic
typechecking or a package/database test pass.

Self-review checked that the fence precedes the first in-transaction consume,
policy phantoms and both old/new rule/binding keys participate, row-lock waits are
followed by canonical reads, and no delivery failure deletes an accepted receipt.
It also checked unbound membership withdrawal against the local authority path;
the authored local cases distinguish role/deactivation from team removal. No
network preparation, default grant, identity copy, live effect or external output
path was added. Full compilation and PostgreSQL trigger/barrier behavior remain
unverified until the parent's reserved execution.

## Parent Maxis execution

At 5e161b8f4f166712290a88b3bf3f41a57e2eee0e, the registered Turbo gate passed all
65 kernel/runtime cases with zero skips against the exclusive migrated candidate
database on Windows Maxis, Node 24.19.0 and PostgreSQL 16.15. The original fence
SQL bytes were unchanged. Failed fixture initialization now disconnects its Prisma
client, and standard channels supply their canonical required slug. The cluster
stopped normally; failed prior runs remain retained. See the exact results and
limits in [the integration verification record](../plans/2026-11-07-clients-finance/build-reviews/native-wave3-verification.md).
This does not admit agent financial output or install a canonical migration.
