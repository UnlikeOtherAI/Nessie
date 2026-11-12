# T03C original private-session custody source review

## Findings

**Cutover remains blocked.** The revised human/session readers close the reviewed
UUID-regrant path at their source boundary, but the executing bridge still admits
a computer namespace without admitting the individual sessions it returns or
operates. One independently confirmed source finding follows. A second section
corroborates the separately reported prepared-target revival blocker; it is not
a second claim of independent PostgreSQL reproduction.

All private file/line references below name
`fbf4fb781c32a4f9f354b72df2281c6cb9383524`; public references name
`5688c25c2d9cfa90cc9cf0d84de0403e95cbf0ed`. These are source-path findings,
not installed native, provider, live UOA or retained-userdata exploit claims.

### F1 — P1: the bridge bypasses per-session original admission

**New confirmed source defect; blocking.** Root was notified during the review
and independently traced the same path. Root has assigned the repair to T03C,
including necessary public bridge/daemon/MCP/protocol changes. That assignment
does not change this report's frozen source or establish that a repair passed.

The concrete caller is a freshly admitted original human with a real accepted
private pairing, the actual execution-custody carrier, a current reviewed bridge
binding and the required operation/tool grants. No fabricated receipt, replaced
UUID, administrator override or expired A0 is needed. An unassociated native
history exists on that computer, or a retained managed session has the same
owner key but no `ExecutorPrivateSessionAdmission`. Canonical list/view would
refuse that session. The following ordinary tool path can still reach it:

1. `worker/src/run/executor-coding-sessions.ts:79-106` offers the tools after
   consuming original **computer** authority and matching the binding generation.
   `executor-binding.ts:351-375` under `packages/executor-manage/src/` records that
   generation, owner key and persistent source. These are real protections;
   they do not prove ownership of an arbitrary retained session.
2. `worker/src/run/executor-command-dispatch.ts:76-87,130-140,219-228` stamps the
   binding owner and calls the real command creator. Creation and daemon delivery
   both call `assertExecutorMcpCallPayload` through
   `packages/executor-manage/src/executor-commands.ts:40,139-150`.
3. That guard, `executor-coding-session-owner.ts:191-235`, checks the original
   generation, namespace, persistent captured source and withdrawal debt. It
   never resolves `args.tool`/`args.arguments` into admitted session targets.
   There is no per-session admission query or result filter in this path.
4. Public `src/mcp-dispatch.ts:110-119` forwards tool arguments unchanged.
   Public `src/coding-sessions-daemon.ts:272-280` supplies command ID, command
   rules and the UUID-derived owner key, with no admitted-session set/reference
   or owner generation for the bridge to consume.
5. Public `src/coding-session/bridge.ts:89-101` combines managed results with
   `existing.page(...)` and returns external native session summaries. At
   `:110-118`, `session_status` calls `existing.read(sessionId, detail ===
   'events')` for an external session without an owner-specific association.
   At `:103-108`, Queue/Push/Steer also reach the external sender after its
   separate personal-host gate. These operations do not consult the new
   private-session admission boundary.
6. Legacy managed history is exposed too. Public
   `src/coding-session/managed-bridge.ts:153-159,195-217` resolves or lists it by
   owner-key equality alone. Its ordinary status/send/interrupt/close dispatch
   at `:443-449` uses that resolver. A local matching key is not evidence of an
   accepted owner-specific session association.

The result boundary does not repair this. Private
`packages/executor-manage/src/executor-command-results.ts:108-128` encrypts and
persists the raw result before calling the start-association hook. That hook
only handles `session_start` (`executor-private-session-admission.ts:38-43`).
`readExecutorCommandResult` at `:192-202` decrypts the result without session
projection; the worker returns it verbatim through
`worker/src/run/executor-command-dispatch.ts:59-63,296-300`. Filtering only the
eventual UI would therefore leave the prohibited content in command results
and available to the agent's ordinary result path.

**Effect:** an authenticated original computer binding can discover/read
unproven external history and operate unproven same-key managed history while
the direct session API correctly refuses it. A legitimate new pairing to a
computer containing another human's native history is a concrete ownership
counterexample: current pairing/resource possession cannot establish that
history's original human. The source proves the missing authorization path;
it does not prove that an installed protected host permitted any provider I/O.
Reviewed local configuration, personal custody, provider availability and
native execution restrictions still apply independently.

**Minimal owner fix:** T03C/root must make the real bridge's target and result
boundaries consume the same immutable per-session owner/generation evidence as
the canonical reader. Refuse unknown native/external and legacy managed
histories until T04/T05 supplies actual owner-specific capture/import evidence.
Filter or refuse before raw result persistence and downstream delivery. Preserve
positive support for the actual accepted managed-start producer, exact retries
and its admitted session. Do not adopt inventory, relabel keys/history, or infer
ownership from roots, titles, current login or an owner's computer receipt.

**Necessary durable acceptance:** through actual create/poll/receipt/result and
public bridge handlers, exercise one positively admitted managed start alongside
an unadmitted same-owner-key managed history and unadmitted external history.
Cover list/status/history, applicable input/interrupt/close/Queue/Push, raw
generic `executor_mcp_call` and the seven-tool wrapper. Unknown entries must not
enter stored results or agent output. Repeat after subject replacement plus
independent computer use/Admin regrant, and after authority changes between
enqueue, daemon collection and result intake. Use real generic admission/custody;
mocking an owner-authority port to return success would not establish this fix.

### F2 — P2: prepared target equality permits restoration of an old continuation

**Separately reported runtime blocker, with independent committed-source
corroboration. SQL correction and PostgreSQL behavior remain unreviewed here.**

Prepare a person-assignment continuation for a currently eligible target T with
subject S, before T has an assignment on this executor. Change the local stable
reference to S2, then restore S before the continuation expires. Keep the
confirming actor's real admission/custody, computer-management permission and
the computer authorization revision unchanged. The reference changes must
permanently invalidate this prepared decision, including when no caller tries
to consume it between the two mutations.

Committed `packages/executor-manage/src/executor-access-changes.ts:176-189`
captures `targetUoaSubject`. Confirmation at `:298-305` locks the current target,
resolves its fresh roster subject and compares only equality with the stored
string. A mismatch throws before the pending-row claim at `:324-327`; it does
not persist invalidation. The public wrapper at `:363-372` runs this in a
transaction, so throwing after a transactional stamp would also roll that
stamp back. Restoring S makes the same comparison pass again, unless a durable
reference-mutation fence has independently invalidated the continuation or
advanced a checked generation/revision.

The inspected immutable `03000` migration's user-subject branch at
`api/prisma/migrations/20261108003000_executor_private_assignment_subject_authority/migration.sql:89-91`
invalidates existing assignments, not pending continuations. The selected
no-assignment target makes the missing historical fence explicit rather than
depending on an unrelated grant/revision change. Fresh UOA roster membership
at the later confirmation does not prove uninterrupted identity-reference
continuity since preparation.

The SSO factor does not supply that missing history.
`packages/executor-manage/src/executor-access-verification.ts:12-31` binds the
pending row/token/digest; `api/src/services/executor-sso-verification.ts:33-51`
binds UOA verification to that action digest. The caller then still reaches the
current-subject comparison above. A valid factor proof is not a replacement for
permanent invalidation of the old prepared target decision.

**Minimal owner fix and acceptance:** T03C owns a permanent fence caused by the
subject/reference mutation, serialized with prepare/confirm under the relevant
locks. Rejection-time mutation alone is insufficient. Prove both change/attempt/
restore and change/restore with **no intervening consume**, plus stale SSO
verification, target-lock contention and concurrent confirmation. Keep new
explicit computer regrants legitimate and separate from original session
custody. This report does not prescribe or certify the unpublished SQL.

The parent relayed T03C's own real gate result during this review: 29 cases,
23 passed, six failed, zero skipped; 21 prerequisites passed and the team gate
was not reached. Five failures were reported as exact-enrollment fixture
failures; the sixth was prepared-target revival after replacement/restoration,
despite an intervening denial. The exact runtime source/schema tuple and raw
logs were not supplied to this reviewer. Those numbers are attributed evidence,
not a rerun, a verdict about all six causes, or qualification of the committed
source/draft migration combination. T03C reportedly preserved the first targets
and evidence and is preparing fresh final targets after correction.

## Reviewed source and working boundary

- Host: Maxis, Windows; probe runtime Node v24.19.0.
- Exclusive assigned tree:
  `C:\Users\ondre\.t3\worktrees\Nessie\t3-c0de6920`.
- Branch: `t3/t03c-original-custody-source-review`. Before any writes, HEAD was
  clean at `4291696474fabeccc0bbd0c36bb94958c7fd593e`.
- Fetched `origin t3/private-session-custody-repair`; fetched HEAD was exactly
  `fbf4fb781c32a4f9f354b72df2281c6cb9383524`. It was not merged into the review
  branch. The appropriate root comparison base/merge-base is the assigned HEAD
  above: 93 changed files, 4,087 insertions and 1,548 deletions. Against the
  original rejected T03B `e97125e9498e5f6414a48e2b83cbd60e1a36a0fd`, which is
  also an ancestor, the full comparison is 83 files, 3,631 insertions and
  826 deletions; that comparison includes intervening root prerequisites.
- Verified ancestry of `58a3a713230a69303499a996128d184d0ac3027b`,
  `249c1d0ab24526b5ce1478fa02572e17551b700d`,
  `c5dc9595bb2a33fe9b3af9f0dd04d32241934f01`,
  `4bc961d51737c7467c5c99585762bf655eb89e62`,
  `20cdab22de68ef0431f590458a55072283ebbe50` and predecessor
  `04239cc22c3709536340d15408f2759d940a1d35` in the reviewed private commit.
  Both root and reviewed private gitlinks identify the public revision above.
- Source reads used immutable Git objects, not another worker's files,
  dependencies, generated artifacts or draft migration. The probe disables Git
  replacement objects. No peers/general feed were polled; no ChatterBox tools
  were exposed. No delegates were started.

Read project/global instructions, the fetched `nessie-skills` Unslop skill,
testing and organisation-administration standards, the T3 plan/foundation,
protocol, source mapping, delivery/review-closure records, the prior T03B review,
and current original-session-custody/sharing documentation. The goal remains
coding sessions through the original T3 behavior on the executor/backend,
complete retained histories and phone/personal-computer clients with narrow
app changes. The integrated passive engine does not implement the missing
gateway, runtime, importer, native host or canonical sensitive-delivery broker.

## Corrections supported by this source inspection

These are source observations, not functional passes or SQL guarantees:

- The T03B UUID-only predicate is no longer sufficient at the revised guard.
  `executor-private-session-owner.ts:89-114,128-144` compares immutable owner
  UUID/subject/org/team/generation evidence with the actual generic carrier and
  current references. `executor-coding-session-owner.ts:64-68` requires its
  process-local receipt. Independent computer use or an explicit B Admin
  regrant cannot, by those paths alone, mint A's owner receipt. F1 identifies
  the remaining namespace-versus-session defect, not a claim that B passes this
  revised original-owner comparison on A's existing executor.
- A1 read is separated from A0 control in
  `executor-private-session-owner.ts:98-114`. The original credential lookup
  is inside the control branch, so A0 expiry/GC is not itself a read predicate.
  `executor-private-session-grants.ts:13-27` ties owner reads to actual session
  admissions; `executor-session-access.ts:113-117` computes `canShare` from read
  ownership and `canInteract` from control. A read-purpose receipt fails the
  class's control-purpose comparison at `executor-private-session-owner.ts:34-37`.
  The initial 04239 A1 proof-ID refusal is source-corrected.
- Direct list/view/action/sharing and realtime callers use that canonical
  session boundary. In particular, actions check `canInteract` before enqueue
  and again at signed delivery (`executor-session-actions.ts:47-50,70-74,136-146`).
  Realtime freshly prepares the recipient's own carrier in
  `api/src/realtime/delivery-entitlements.ts:138-146`. The legacy management
  metadata endpoint calls `readExecutorSessionMetadata` after asynchronous
  hydration (`api/src/services/executor-coding-session-reads.ts:100-105`), whose
  query uses `sessionAccessWhere`. It is distinct from F1's raw MCP result path.
- Explicit output shares pin recipient/grantor subjects and original generation
  in `executor-session-shares.ts:70-104` and recheck those references in
  `executor-private-session-grants.ts:37-55`. The bound email doorway converts
  a unique current canonical roster match to a UUID; it does not read a local
  email mirror. Current target locks/roster and actor consumption remain in
  the write chain. Permanent mutation/restore behavior still depends on the
  unreviewed correction SQL; matching current strings alone cannot prove it.
- Renewal at `executor-owner-renewal.ts:17-50,57-70` requires the original
  evidence plus the caller's live original credential or exact non-null
  original family/connection/client-domain continuity. An unrelated same-subject
  login cannot renew. The writer updates current custody and audit, not the
  original owner row/history. Pairing retry/confirmation paths also require
  original authority; new pairings create separate executor rows.
- Start association at `executor-private-session-admission.ts:32-77` consumes
  fresh owner authority, matches the binding generation/reviewed bridge/tool/
  owner key, and enforces exact retry fields and explicit conflicts. Inventory
  never calls it. `firstObservedAt` is nullable without a schema default and
  is populated only in inventory INSERT data from the database clock
  (`executor-session-views.ts:67-99`); the comparison rejects null/older rows
  and is not positive ownership evidence. No source backfill was introduced.
- The prior import-only defect is corrected by
  `04f312a180e83165bdb579e990bdd25a7db3b745`; the roster imports its actual
  defining module. It is not an open finding. General Admin management and
  last-current-admin checks remain separate from original-session custody.
  Reviewed bound branches use UOA admission/rosters and stable subject anchors,
  not local identity/profile/membership copies. Unbound local branches remain
  explicit; their behavior was not run here.

## Fixtures, remaining dependencies and unverified edges

`private-assignment-fixture.ts:42-82` creates isolated encrypted synthetic
custody, verifies signed application assertions in the synthetic transport and
uses the actual `createUoaHumanAdmission`/`prepareActorHumanAuthority` path.
`original-coding-fixture.ts:29-34,61-110` calls real enrollment, connection,
binding, command poll and receipt services. `executor-custody-http-fixture.ts`
registers the actual routes and canonical directory, with a synthetic UOA factor
transport bound to actor subject/action digest; the new API test consumes the
prepared continuation. The new worker test calls the real offer service.

These fixtures do not mock original-owner authorization success. Package-level
`people(...)` supplies a synthetic target roster to the production snapshot
factory; API tests separately exercise the canonical roster transport. The
HTTP harness supplies already admitted actors at its request-auth seam; it
does not test browser authentication middleware. Its synthetic daemon result
is not an execution of public `managed-bridge.start` or a provider. That explains
why successful service fixtures alone would not close F1. No fixture was run
by this reviewer.

The normal signed result state machine requires sequential receipt transitions,
with an existing `unknown_outcome -> result_acknowledged` reconciliation path
(`executor-command-results.ts:47-54`). The new admission predicate does not
independently require non-null `acceptedAt`/`startedAt`; this observation alone
does not establish a forged accepted result, because terminal signed producer
evidence may reconcile missing acknowledgements. Actual producer/reconciliation,
old-observation, inconsistent duplicate and post-capture-reset cases remain
functional acceptance work. The pure replay-expression probe is not that proof.

Current transaction paths show reference locks and repeat generic custody
consumption. This review does not certify lock ordering, concurrent invalidation,
roster freshness under races, stream/native stop, SQL trigger effects, or the
five reported enrollment failures. Initial action answers are checked against
the stored pending request; the public `session-answer.ts:133-135` checks the
current native request again. No stale-answer delivery was executed here.

T04/T05 still owe a real owner-specific capture/import association that binds
the original human/generation, exact executor/session/native lineage, admitted
physical root and capture generation to independently proven custody. A source
root, filesystem possession, native alias/title or current pairing cannot supply
that evidence. T07/T08 must consume the same source mapping, current authority
and independent writer/holder generation, rather than electing ownership from
inventory. These are missing interfaces, not authorization success placeholders.
There is no existing external/native association producer in this checkpoint.

The known A1 mobile-control gap is an explicit unimplemented T05/T08 dependency,
not a newly found read-to-control bypass. A1 still needs independently prepared
and consumed original-host/delegation evidence bound to the actual native holder,
connection generation and action. Fresh same-human admission must not silently
replace A0's execution custody. Gateway/runtime/native/import/broker integration
and the all-retained-history journey remain incomplete.

## Verification performed and limits

- Immutable Git diff/caller/export/type-boundary inspection. Root-to-reviewed
  `git diff --check` passed. No strict compile, module-link or typecheck pass is
  claimed; generated Prisma/declaration compatibility was not executed.
- Ran the adjacent source probe with
  `node --max-old-space-size=128 docs/reviews/2026-11-08-t03c-original-custody-source-probe.mjs`
  on Maxis: **nine checks passed**, zero package imports or authority/service
  invocations. Peak reported Node RSS: **72,280 KiB**, below the **256 MiB** cap.
  It evaluates unchanged extracted pure list/filter, observation-fence and
  replay-comparison expressions, plus structural boundary assertions. The sole
  expression transformation removes one TypeScript type assertion. It neither
  constructs successful human carriers nor implements an authorization engine.
- Inspected immutable `03000` only. **Draft `04000` and its deploy-incompatible
  manifest were intentionally not read.** Their absence from this committed
  checkpoint is not a new defect. Owner immutability, permanent invalidation,
  delete/restore fences, withdrawal triggers, deployment drain and migration
  compatibility remain unreviewed pending an exact committed SQL/source tuple
  and the owner's real migrated evidence. The prior T03B team-DELETE finding
  is therefore not declared closed or rediscovered here.
- No dependency setup, compilers, package suites, database/migration commands,
  browser/native/provider/live-UOA/vault operations, services, credentials or
  retained user data were used. No PRIMARY/heavy lane was consumed. No product
  files were changed and no PR, merge or watch was created.

This scoped report and its probe are the review deliverable. Product repair and
functional/manual acceptance remain with root/T03C and the named later owners.
