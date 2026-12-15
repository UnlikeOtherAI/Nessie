# T03B private-computer authority review

The cutover remains blocked on original private-session ownership. Exact
UUID/subject product assignments improve whole-computer admission, but an
authorized computer regrant can still become somebody else's session ownership.
The original roster import defect is source-corrected; its functional gates
remain pending. No product changes were made in this review.

## Scope and source

- Host: Maxis, Windows; Node v24.19.0.
- Assigned tree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-6c989317`.
- Branch: `t3/review-t03b-private-assignment-authority`.
- Review-tree and required parent private base:
  `ad4fc85a35aea15188de331609fe36765a5f5a78`.
- Indexed public executor, also inspected exclusively through committed objects:
  `2bc2a8411c68908586c6df5d3352fb82506a6d60`.
- Reviewed private branch: `t3/uoa-private-assignment-authority`, fetched from
  origin. Exact comparison: `b3d135ba5469aaa1bea42344df1f68ca6acbd883` to
  `e97125e9498e5f6414a48e2b83cbd60e1a36a0fd` (49 files, 1,911 insertions,
  782 deletions).
- Root's import-only correction: `04f312a180e83165bdb579e990bdd25a7db3b745`,
  whose parent is exactly e971. Its committed two-line diff was inspected.
- Read project `AGENTS.md` and the fetched `nessie-skills/skills/unslop/SKILL.md`.
  ChatterBox tools were not exposed. No delegation, sibling files, dependencies
  or build outputs were used.

Unless another revision is named, every file/line below refers to **e971**.
Findings are source-path proofs or explicitly bounded hypotheses, not live
UOA, PostgreSQL, browser or provider exploit claims.

## F1 — P1: computer grants can still mint original session ownership

**Status: unresolved, blocking; source-path proof plus pure-expression probe.**

Let U be the original local UUID, A its original pairing subject, and B a
different, freshly admitted UOA subject now attached to U. Keep the original
computer's selected team and pairing identity A. B must have real fresh UOA
membership; this scenario does not fabricate an actor carrier or rely on a local
membership copy.

### Independent share reaches the UUID-only bridge owner check

1. Retain an independently authorized whole-team share, or a project share with
   its actual product membership, plus an assigned agent with the required
   reviewed operation and logical-tool grants. Direct A grants correctly become
   invalid on the subject change.
2. `executor-availability-resolution.ts:159-190,206-226`,
   `executor-binding.ts:200-202,240-326` and
   `executor-command-fence.ts:190-216,252-272`, all under
   `packages/executor-manage/src/`, accept the independent shared-use path after
   general human admission. `executor-scope-facts.ts:30-39` explicitly supplies
   `humanAssignment: 'use'` when `sharedUse` is true without a direct human row.
3. `executor-binding.ts:350-369` captures B's current authority and adds B's own
   persistent source under the owner key. Neither operation compares the original
   pairing subject. Thus a new binding does not need to reuse A's stale carrier.
4. `executor-coding-session-owner.ts:60-61,123,153-154,180-204` compares pairing
   ownership by UUID. Its query does not select `pairingUoaIdentity`. The new
   binding has its own exact captured proof/source, satisfying the distinct
   captured-source checks. `executor-commands.ts:44,120-148` calls this guard at
   creation and daemon delivery. `worker/src/run/executor-coding-sessions.ts:75-91`
   uses the same UUID predicate when offering the seven coding tools.

At public **2bc**, `src/coding-sessions-daemon.ts:85-86,272-280` derives the bridge
namespace from executor, agent, user UUID and optional context. The bridge does
not receive a pairing subject in that stamp. `src/coding-session/bridge.ts:86-101,
110-118` permits listing external sessions and reading their status/history;
`src/coding-session/managed-bridge.ts:429-449` addresses managed sessions by the
same owner key. With the same agent/context, a replacement subject retains the
same namespace. Advertised bridge list/wait and, where locally permitted,
start/send/interrupt/close therefore cannot rely on this guard for original
human ownership.

The public runtime has an independent personal-inference host-isolation guard:
`src/personal-inference-guard.ts:162-165` and
`src/coding-session/managed-bridge.ts:421-423`. It can refuse host start/send/review
when personal protection is active. Reviewed configuration, local command rules,
provider availability, existing-source withdrawal and pending close requests
remain additional conditions. No actual protected host execution or credential
access was attempted or demonstrated. Those conditions do not turn the UUID
comparison into original human identity.

### Explicit Admin regrant also opens the session reader/input arm

An independently authorized computer manager can call
`PUT /api/executors/:executorId/sharing` with a person/Admin change for U.
`executor-private-assignments.ts:28-33,55-70` freshly admits B as target, pins B
and clears invalidation. This is a legitimate computer grant; it must not grant
A's private content.

`executor-session-access.ts:103-105` nevertheless combines `pairingOwnerUserId=U`
with that now-valid `(U,B,admin)` assignment to admit the entire owner arm. It
does not check pairing subject A or original session ownership. Callers include:

- `GET /api/executor-sessions` via `executor-session-shares.ts:10-42`.
- `GET /api/executors/:executorId/coding-sessions/:sessionId/view` via
  `executor-session-views.ts:22-43` and `requireHostSession`.
- `POST .../:sessionId/actions` via `executor-session-actions.ts:43-50,70-83`;
  signed exchange rechecks `requireHostSession` at lines 136-146, so it repeats
  the same faulty ownership inference. Snapshot/online/pending-request checks
  remain required, but do not establish original ownership.
- Realtime delivery calls fresh admission and `canReadExecutorSession` in
  `api/src/realtime/delivery-entitlements.ts:135-146`, so after regrant it also
  reaches the same owner arm.
- The management Close door uses `executor-coding-session-closes.ts:256-285`:
  independent management, UUID ownership and an actual reported session suffice.

Before regrant, invalidation correctly excludes B from the session-owner arm.
The defect is treating an authorized computer grant as authority to reopen it.
The UUID-only owner helper predates this diff; e971 does not introduce that
helper. The new explicit subject repin/clear path and changed session predicate
still fail to close the original-custody boundary required by this checkpoint.

### Renewal/re-pair must not retarget retained A history

The existing `POST /api/executors/:executorId/owner-confirmation` reaches
`api/src/services/executor-owner-confirmation.ts:40-66`. When the old proof is
missing/spent, it checks the caller's current proof, UUID and selected team, then
overwrites `pairingUoaIdentity`. It does not require its subject to equal the
previous pairing subject. A fix that only compares today's mutable pairing
identity will reopen A's retained namespace after it is changed to B.

The existing metadata cannot generally resolve that history:

- `ExecutorHostSession` (`schema.prisma:7629-7662`) has `ownerKey` and observations,
  but no immutable human/custody generation per session. External sessions use
  the common existing-session owner key.
- `ExecutorBinding.humanAuthority` and `codingSessionOwnerKey`
  (`schema.prisma:8087-8117`) preserve an individual binding's source. Bindings
  can disappear with retained runs; they are not a complete retained-session map.
- `ExecutorCodingSessionSource` (`schema.prisma:8216-8230`) preserves distinct
  actor/proof digests per namespace, but has no session ID or ownership generation.
  Both A and B sources can coexist under one UUID-derived key. Choosing one or
  unioning them cannot prove which human owns a particular retained session.
- T3 source/root `captureGeneration`, `writerGeneration`, native alias and storage
  references identify source/lifecycle provenance, not human ownership. They are
  not a substitute for owner-specific continuity evidence.
- Migration `20261018024000_close_persistent_coding_source/migration.sql:13-24`
  prevents organization/owner-UUID/team moves once persistent sources exist. It
  does **not** pin `pairing_uoa_identity` or prevent a subject replacement in the
  same UUID. Neither does e971's machine invalidation trigger at lines 147-152.

**Minimal owned repair:** executor-manage should own one separately prepared and
consumed original-pairing/session-owner authority, with a non-serializable
prepared receipt and an explicit immutable pairing/owner-generation reference.
Its scope must bind executor ID, original user UUID, exact subject, organization,
team and original accepted custody. Fresh general admission remains required.
Computer grants must never create this receipt. Apply it to the owner arm of
session reads/views/realtime, share/control capabilities, input enqueue/exchange,
management Close, bridge offers, command creation and delivery. Update
`ExecutorOwnership`, `ExecutorMcpCallAuthority` and worker `OfferBinding` callers;
the current `{pairingOwnerUserId, scopeKind}` or bare UUID argument is insufficient.
Keep deliberate internal withdrawal/close operations distinct from a human's
permission to operate somebody else's session.

Root owns the API/custody integration with that service, including
`confirmExecutorOwner`, both pairing writers and persistent-source admission.
Until owner-specific continuity can be proven, refuse cross-subject renewal of
an existing executor and refuse unproven retained-session ownership. Same-subject
explicit custody renewal also needs evidence linking the original generation.
A new pairing may create a new executor/generation and revoke the prior one;
it must not move old rows, rewrite owner keys, relabel native histories or infer
their ownership from today's login. Where original evidence is absent, renewal
or retained access remains unavailable. No migration backfill from current
custody is acceptable.

The separate personal ChatGPT principal/challenge boundary already compares the
captured identity to the current exact subject/org/team and consumes original
custody: `packages/team-admin/src/executor-personal-principal.ts:47-60,103-119`
and `api/src/services/executor-personal-delegation.ts:48-53,89-95`.
This review does **not** establish a bypass of that challenge or canonical vault.

## F2 — P2: deleting a pairing-team reference leaves restorable live grants

**Status: source-path storage-invariant defect; not executed on PostgreSQL. No
ordinary HTTP team-delete capability was established.**

The new migration's team trigger (`migration.sql:156-161`) handles UPDATE only.
For a bound private executor with explicit `pairing_team_id`, direct human
grants, and no sharing row, deleting its referenced local team leaves the
assignments uninvalidated: pairing-team is text, not a team FK, and no DELETE
trigger handles this reference. The placement trigger at lines 128-142 only
helps null pairing references, even if a sharing row is deleted by cascade.

Recreate a legitimate team reference in the same organization with the same
external team ID and freshly admit the same human. Ordinary inventory/detail
and owner-session reads can then match the original grant again through
`executor-team-scope.ts:11-21`, `executorHumanAssignmentWhere` and
`sessionGrantWhere`, without explicit regrant. During the missing reference,
those reads correctly deny; restoration is what revives the row.

**Minimal fix/owner:** the assignment migration owner should invalidate matching
explicit references using the OLD team ID/external ID and old organization before
DELETE/cascades, returning OLD, with the same permanent timestamp semantics.
Do not clear it on a recreated reference. Qualify concurrent delete/recreate
against grant/revoke in the isolated database. This finding is bounded to that
storage contract and subsequent read callers, not an asserted remote mutation
exploit.

Also test placement INSERT and `executor_team_access.executor_id` UPDATE, which
are outside the current trigger event list, and the supported legacy project
placement branch. Their full end-to-end consequences are unverified hypotheses,
not additional confirmed findings here.

## F3 — P1 import defect: source-corrected, verification pending

At e971, `packages/team-admin/src/executor-assignment-roster.ts:8` imported
`listTeamMembers` from `./uoa-org-roster.js`, which neither defines nor reexports
it. The defining export is `uoa-org-roster-pages.ts:45`. The root team-admin
index reexports the new helper through `uoa.ts`, so a normal API/worker module
link/typecheck encounters the invalid named import.

Root's exact correction **04f312a180e83165bdb579e990bdd25a7db3b745** imports the
function from its defining module and leaves the assertion/types on the existing
module. Static inspection confirms that correction. No module-link, compiler or
application gate was run by this reviewer. Do not count this as an unresolved
original defect, or as functional verification of the correction.

## Other inspected boundaries and limits

The additive migration replaces the obsolete immutable trigger and preserves
the old migration source. The backfill uses only original user FK plus exact
subject, with no email/profile/member joins. The narrow invalidated-row UPDATE
bypass preserves identity/role fields and cannot clear invalidation. Bound and
blank bindings do not select the new writer's local-membership branch.

Actor/target/current-admin reference locks, fresh actor prepare/consume, opaque
30-second roster binding, exact-team signed transport and target subject repin
are visible in source. The active direct-grant readers require both UUID and
subject and reject invalidated rows. The sole target-lock race fixture covers
one subject-update direction; this review does not certify concurrent behavior
of the other source/reference mutations or trigger lock ordering.

The roster creates canonical subject-only FK anchors after active exact-team
roster admission. It does not write profiles or membership rows. A later invalid
row may leave earlier harmless anchors, but no grant is applied after the
roster throws. This is not a forbidden profile mirror. Default and API loaders
fail on incomplete pagination; duplicate and padded subjects are rejected.

Internal `sessionGrantWhere` calls in session alerts/audience only shape product
recipients. Realtime's final fresh recipient admission is present. They do not
independently grant bound human access; they share F1 after an authorized repin.

The extraction into private-assignments/create/access-contract modules retains
their old exports. No further definite missing export/signature defect was
identified. This is not a compiler or dependency-cycle gate pass. Local and agent
behavior is represented in the new tests, not established by running them.

The real-PG fixture constructs opaque actor receipts through the actual generic
admission factory with signed synthetic UOA responses and real fixture custody.
It creates no local bound membership/profile copies. Its package-level target
loader supplies synthetic people directly through the production snapshot
factory; the API test separately uses the canonical signed roster path. The SQL
upgrade fixture runs the actual old/new trigger SQL over a deliberately reduced
schema, so it does not replace a full migrated Prisma/API database qualification.

## Verification actually performed

- Committed Git object/diff/export/caller inspection; no dirty sibling reads.
- The integrated probe disables Git replacement objects when reading its pinned
  source, so local replacement refs cannot change the expressions it examines.
- `git diff --check` for the exact T03B diff and review files passed.
- `node --max-old-space-size=128 docs/reviews/2026-11-08-t03b-assignment-authority-probe.mjs`
  passed on Maxis. Peak reported RSS: 72,152 KiB, below 256 MiB. The probe reads
  immutable objects and executes unchanged extracted pure function bodies and
  expressions. It confirms shared scope without a human assignment, UUID-only
  owner acceptance, current-subject session-filter construction and unchanged
  UUID-derived owner-key text across subjects. It is **not** full module/service,
  Prisma, SQL, authority-carrier, provider or browser execution, and implements
  no synthetic authorization engine.
- No install, compilation, package suites, database/migration execution, services,
  browser/native/provider/live-UOA/vault operations, credentials or retained user
  data were used. No resource lease or PRIMARY was consumed from T02C.

## Acceptance owned by the coherent repair and verification owner

1. Use a fully migrated isolated empty-mirror database and the real signed
   synthetic UOA/admission transport. Run the four existing
   `test:executor-private-assignments` Turbo gates with exported isolated
   `DATABASE_URL`, then relevant session/command/custody gates and scoped
   module/type checks, after the coordinator's resource handoff. Do not count
   skipped database tests, syntax stripping or this pure probe as that pass.
2. Create A/U-owned retained managed and external sessions. Replace U's subject
   with freshly admitted B in the same team. Preserve independent whole-team
   and, separately, project-use access. Verify unrelated permitted computer
   management/use remains available while A's session inventory/content,
   realtime, shares, Close, answers/input and provider bridge are denied to B.
3. Explicitly regrant Admin to (U,B) through the real People HTTP route and the
   prepared confirmation route. Repeat every denial above, including commands
   already queued and newly bound commands at daemon delivery. Assert the grant
   really committed with B and invalidation cleared so the test cannot pass by
   failing its setup. Exercise the delegated bound assistant path too.
4. Expire/withdraw A's original custody and attempt owner-confirmation/renewal
   as B. A mutable current identity must not retarget old history or namespaces.
   Check same-subject explicit renewal separately, unknown/legacy continuity
   denial, repeated reference restoration, and new pairing without history/key
   rewrites or implicit native-session ownership.
5. Delete/recreate the explicit local pairing-team reference, including a
   same-external-ID new local UUID. The old grant stays invalid until an explicit
   authorized computer regrant; that regrant still cannot create private-session
   ownership. Cover actual current-admin removal, source/user/org/team/scope and
   legacy placement updates/deletes and concurrent grant/revoke lock ordering.
6. Invalidation triggers only stamp assignments; they do not invoke
   `nextAuthorizationRevision`, end leases or enqueue closes. Future command and
   session queries read the fence, but existing host execution/live channels need
   their own actual withdrawal test. Do not infer teardown from row invalidation
   or from a successful new-request denial. Provider/native host-isolation and
   live UOA/browser custody acceptance remain separate, coordinator-owned proof.

The corrected source is useful for isolated repair/migration qualification, but
e971 plus 04f is **not** an accepted full repair or an integration/deployment
candidate. F1 remains blocking; F2 needs its bounded storage correction and real
database regression. The live identity, browser and provider custody proofs
remain outstanding. No engine implementation, stats/token/billing work,
integration, PR or merge was performed in this review.
