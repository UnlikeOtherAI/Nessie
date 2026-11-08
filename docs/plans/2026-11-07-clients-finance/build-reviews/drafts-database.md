# Draft database, concurrency and lifecycle review

Do not accept the P2 draft backend yet. The reviewed source has an in-flight UOA revocation gap, an exact-retry race and a namespace-transition parser regression. Its database boundary also has a conditional raw-DML lock inversion and incomplete receipt/event truth checks. The last two require PostgreSQL reproduction; no SQL result is claimed here. Team archive retains local rows, so the new restrictive foreign keys alone do not demonstrate an archive regression.

## Revision, ownership and evidence limits

- Assigned and confirmed full worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-29997bf9.
- Exclusive branch: t3/review-drafts-database.
- Exact base and initial HEAD: 8db9ace690a9cfec9b0beb19073faad82df87a5d. Git status was empty before any edit.
- Only authored file: docs/plans/2026-11-07-clients-finance/build-reviews/drafts-database.md.
- Environment: Minis, Windows; Node REPL filesystem reads and explicit-cwd execFile Git/Node/ripgrep calls. Shell exec failed with Access is denied, OS error 5.
- The coordinator-owned Maxis verification remains frozen at 13ca6d20b4dc4cdbfbde576557fbe20697584693. This reviewer did not access or change that checkout, its resources, processes or database.
- No checkout creation/switch, primary/sibling write, source fix, install, package/Turbo suite, SQL, database/migration execution, server, browser, native work, subagent, PR, merge or cleanup.
- ChatterBox native tools were unavailable. No native identity, registration, inbox result or reservation was invented.
- Read AGENTS.md; the accepted plan and relevant acceptance entries; the prior foundation database/security reports; draft/reference/focused testing guides; team archive, team model, durable local-state, testing and migration standards; the sources cited below.
- Used [Unslop](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md), blob 354fe6c1020d41673b3615a80cd2da2f74339f18. GitHub CLI authentication was unavailable; the connected GitHub file reader supplied the skill.

P1 below means a concrete revocation-boundary failure in the new capability. P2 means an availability or declared database-invariant defect under its stated conditions. None is an observed production incident. Direct-DML findings require a writer with the relevant table privileges; live grants were not queried.

## Prior findings and immutable history

The prior foundation-database.md describes source at e01aa6a93b35365aeb3f83489650cd73ef46b2e5. Its DB-01 through DB-04 are not new findings in this report.

Commit 8bc8fe84ed8d2d6d9c90512382d36330656e3d8c changes transitionFinanceClientNamespace to lock the setting row before the endpoint advisory lock, returns the current generation on stale CAS without CRM dependence, adds a namespace shape CHECK, and blocks binding DELETE while its owners exist. The intended metadata recovery has a new parser regression, DDB-03 below: the strict picked schema rejects the normal stored endpoint field before it can compare generations. A malformed UUID/absent setting also has no ordinary transition repair; the forward shape constraint needs valid existing data at deployment. This review distinguishes the new parser defect from the old admission/lock-order findings.

The original 20261108010000_finance_client_binding migration remains untouched. The inspected SQL blobs are:

| Migration | Git blob |
| --- | --- |
| api/prisma/migrations/20261108010000_finance_client_binding/migration.sql | ff4bea868bdc5a6a23f1c8ebb9475e7e52d22420 |
| api/prisma/migrations/20261108015000_finance_client_binding_guards/migration.sql | b1dc6d7fe9c2ea80a088b7278c2f07d0d1187719 |
| api/prisma/migrations/20261108020000_finance_drafts/migration.sql | 591252b7ea5c57ccd34743979076e969a188e6f6 |

All SQL remedies below require a later migration. Do not edit any of those committed files. Commit 0a1389f16704da49e90956a645fe75a7f11be421 explicitly aligns Prisma update actions with SQL NoAction; that already-fixed relation mismatch is not a finding.

## Findings

### DDB-01 — P1: final draft admission reuses UOA roles after archive withdrawal

Sources:

- api/src/services/finance-drafts/access.ts:13–27.
- api/src/services/finance-drafts/service.ts:78–96, :109–129.
- api/src/services/comms/access.ts:17–33.
- packages/runtime/src/comms-team-membership.ts:22–34.
- api/src/services/request-admission.ts:83–99.
- api/src/services/team-archive.ts:70–81 and packages/runtime/src/uoa-revocation-credentials.ts:8–21.
- Existing consumption contract: packages/runtime/src/actor-human-authority.ts:57–65; packages/runtime/src/uoa-human-admission.ts:181–230.

The route initially obtains fresh UOA authority for a mutation. However, repeating requireFinanceDraftAccess does not consume that carried authority. For a UOA-bound organisation, isLiveCommsTeamMember checks the unchanged local org/team references against Object.keys(actor.actionContext.uoaTeamRoles), which were captured at request admission. The remaining checks reread the local superAdmin flag and Finance rules. They do not check proof revocation, receipt expiry, current organisation/team entitlement or session custody.

Deterministic supported-service schedule:

1. Admit a human super-admin with explicit Finance view/edit and a valid bound team.
2. Start save at revision R. Pause immediately after its canonical CRM resolution returns, before its native transaction.
3. Archive that exact team through the supported UOA flow. Await retireArchivedTeamAccess completion: the captured assurance credential and its session family are revoked; local team/org references remain, as required for held deletion.
4. Resume save with no linked files, unchanged CRM binding/authority and unchanged local Finance rules.
5. The reference fence succeeds. The purported fresh access check still finds the team in the old role map. The draft, committed operation, event and audit entry can advance together after withdrawal.

Deletion can instead wait on the draft-team lock and then pass the same stale membership check without any CRM dependency. A sufficiently delayed request can also outlive its original UOA recheck deadline. This is not an allegation that a newly authenticated archived-team request bypasses the normal request gate.

Violated invariant: current actor/team authority must still admit the local native write after source I/O and lock waits. The supported archive is not supposed to require deleting local team rows to revoke authority. Reusing an admitted role object does not establish that final boundary.

Minimum remedy: reuse the existing human-authority prepare/consume machinery. Prepare current authority outside namespace/row locks; consume its exact scoped receipt and locked custody inside the commit transaction after waits and before native mutation. An expired/revoked proof refuses or restarts preparation without writing. Use the resulting current entitlements for policy evaluation, preserving local-mode authority and stable original actor attribution. Do not add a Finance membership/lifecycle copy. Apply the same supported authority check to protected read/replay delivery where required.

Bounded observed evidence: actual access.ts and comms-team-membership.ts loaded in memory with controlled database/policy/admission substitutes still admitted edit after the substitute proof became revoked; there were zero custody reads. This confirms the missing check, not an actual UOA archive or PostgreSQL commit. The real schedule remains unchecked.

### DDB-02 — P2: an overlapping exact retry can return stale/gone instead of its committed receipt

Sources: api/src/services/finance-drafts/service.ts:45–59, :63–86; api/src/services/finance-drafts/receipts.ts:28–36; docs/testing/finance-drafts.md:125–146.

The first exact-key lookup uses a short, completed team-lock transaction. An absent result is followed by an unlocked draft load and early revision/gone exceptions. The second exact-key check occurs only later inside the commit transaction, after reference fencing.

Deterministic schedule, same org/team/actor/key and exact parsed body:

1. B completes readFinanceDraftOperation with null. Its team lock is released.
2. Pause B before service.ts:55.
3. A commits that same operation, including its native mutation, receipt, event and audit.
4. Resume B. A create/save now sees a newer revision and throws FINANCE_DRAFT_REVISION_CONFLICT; a repeated delete sees deletedAt and throws FINANCE_DRAFT_GONE.
5. The already-committed operation exists, but B never reaches either replay return.

A related window exists when both attempts passed preflight: A commits; a namespace/authority retirement or source denial occurs before B's source/fence work finishes. B can fail that work before the inner receipt lookup even though it owes no new effect. Initial exact replay correctly avoids CRM only when that first lookup already saw the receipt.

Outcome: the duplicate barrier still prevents two native effects, but the concurrent exact-body receipt contract is false for these schedules. A later GET receipt or exact retry can recover; the error must not be presented as proof the original save/delete failed. This is an outcome-truth/availability finding, not duplicate money or an unrecoverable local operation.

Minimum remedy: make an authoritative exact-key/hash read decide replay before returning a preflight stale/gone or source/fence failure that may race its own successful attempt. A narrow approach is to reconcile the exact operation after releasing a failed commit transaction, and before those refusals, retaining the current required action/read authority. Changed bodies still return key conflict; missing receipts preserve the real refusal. Do not reverse namespace/team lock order in only one branch to achieve this, or hold locks over CRM I/O.

Observed evidence: three controlled executions of the actual service.ts source reproduced create/save revision conflict and delete gone when a committed exact operation intervened between the empty lookup and draft read. Schemas, policy, hash, database and scheduling were substitutes. No HTTP or database result is claimed.

Unchecked test: pause an actual empty receipt lookup after its transaction completes, commit A through a second PrismaClient, then resume B. Assert B returns A's original receipt, one operation/event/audit and no additional CRM read where replay is now decisive. Repeat same-key/different-body, save, delete, and retirement after A's success.

### DDB-03 — P2: strict picked namespace schema rejects every valid persisted setting

Sources: api/src/services/finance-clients/namespace.ts:7 and :51–60; api/package.json:241; api/test/finance-clients-namespace-db.test.ts:62–83. This regression was introduced by 8bc8fe84ed8d2d6d9c90512382d36330656e3d8c; it is not a repeat of the earlier missing-current-generation finding.

Namespace is a strict object containing namespaceId and endpoint. Namespace.pick({namespaceId:true}) preserves the strict unknown-key policy. The transition passes the entire persisted {namespaceId,endpoint} value to that narrower schema, so endpoint is now an unrecognised key.

Deterministic supported-interface sequence: initialize or read a valid namespace, then request a same-endpoint reset or an endpoint change using its exact expectedNamespaceId. The picked parser fails, and lines 57–58 raise 503 FINANCE_CLIENT_NAMESPACE_UNPROVEN before CAS or update. A stale expectation produces that same 503 instead of 409 plus the current namespace ID. Valid rows admitted by the new SQL shape constraint necessarily include endpoint, so no normal persisted row can take the intended transition branch.

Pinned upstream proof: Zod 3.25.76 [pick implementation](https://github.com/colinhacks/zod/blob/v3.25.76/packages/zod/src/v3/types.ts#L2608) copies this._def while replacing only shape; its [strict parser](https://github.com/colinhacks/zod/blob/v3.25.76/packages/zod/src/v3/types.ts#L2365) rejects remaining input keys. The repository API dependency is ^3.25.76 and the lock resolves 3.25.76.

Observed bounded smoke: the actual namespace.ts source, using the existing installed Zod 4.6.7 v3 compatibility export, successfully read a valid saved namespace but refused both current and stale transitions with that 503; the parser reported unrecognized_keys: endpoint and the substitute database recorded zero updates. The compatibility runtime is not the repository-pinned installation; the inspected exact 3.25.76 source independently establishes the same rule. No package install, SQL or HTTP was executed.

Minimum remedy is TypeScript-only: validate a deliberately extracted namespaceId property with its UUID schema, or use a distinct metadata parser whose policy intentionally ignores the saved endpoint. Preserve strict validation of the full saved shape for ordinary reads and SQL validation; do not weaken the public request contract. Keep row-before-advisory order and current-generation stale-CAS details. Any SQL remedy remains forward-only.

Unchecked test: against pinned dependencies and a real migrated database, exercise valid same-endpoint reset, endpoint change, stale expectation with CRM unavailable and intended malformed-endpoint recovery with a valid stored UUID. Require one fresh generation/retirement or the exact current-ID 409, never parser-induced 503. The existing lost-response metadata test should catch the valid-row failure if actually run.

### DDB-04 — P2, direct DML: draft row locks and the trigger's team lock invert the service order

Sources: api/prisma/migrations/20261108020000_finance_drafts/migration.sql:50–72, :75–93; api/src/services/finance-drafts/service.ts:78–81, :88–109.

The service acquires the draft-team advisory lock before updating an existing draft. A direct row writer can hold the draft row first and then request that advisory lock from finance_draft_write_guard. This is a different object/order from the prior, fixed installation-setting DB-01.

Deterministic two-connection schedule using an existing live draft:

1. D begins and SELECTs that finance_drafts row FOR UPDATE.
2. S enters a valid service save, obtains endpoint/authority/binding shares and the draft-team advisory lock, then blocks updating D's row.
3. D performs a revision-incrementing UPDATE of the same draft. Its binding-share trigger is compatible with S's share; its write guard waits on S's team advisory lock.
4. S waits on D's row; D waits on S's advisory lock. One transaction must abort before its deferred receipt/event work can complete.

Use an explicit row lock to make the schedule independent of planner timing. This is a source-derived PostgreSQL hypothesis, not an executed deadlock. The deferred guards cannot resolve a wait cycle before they run; rollback protects consistency, not availability. Generic SQL errors are sanitised to 503 by api/src/routes/finance-drafts.ts:40–48; this service has no bounded transaction-retry loop.

Minimum remedy: decide and enforce the supported writer boundary. If writes are service-only, remove direct table-mutation privileges from other effect writers and expose the canonical lock-taking entry point. If direct DML is supported, provide a pre-row acquisition protocol shared by it and the service, covering namespace, authority, binding, team, draft and audit locks. Implement SQL changes forward-only. Moving only the advisory call within a row trigger cannot make it precede an already-held row lock.

Unchecked test: prove the row/advisory wait edges with backend IDs and pg_blocking_pids; record SQLSTATE, rollback state and receipt/event/audit counts. After correction, require consistent completion or a documented stale refusal without deadlock. No current member-facing raw-DML HTTP capability was found.

### DDB-05 — P2, direct DML: matching receipt/event IDs do not prove the native action occurred

Sources: api/prisma/migrations/20261108020000_finance_drafts/migration.sql:95–118 and :125–138; api/src/services/finance-drafts/service.ts:102–129; packages/schemas/src/finance-drafts.ts:67–88.

The lineage trigger checks parent scope/current revision, accepted event kind and correspondence to operation.action. The deferred draft trigger checks linked scope/revision and committed outcome. Neither relates that action to the actual INSERT, live save or tombstone transition. Event content is also independent of the accepted draft snapshot; content_hash is checked only for 64 lowercase hex characters.

Concrete single-transaction DML counterexample to evaluate:

1. Start with a valid live revision-1 draft.
2. Update it to live revision 2 with changed content and a fresh last_receipt_id, leaving deleted_at null.
3. Insert the matching committed revision-2 operation with action='delete'.
4. Insert its unique revision-2 event with kind='draft.delete', content={"deleted":true} and an arbitrary syntactically valid hash.
5. All written scope/revision/kind predicates can pass. The resulting live document has a delete receipt despite no tombstone. get() can expose that inconsistent result because FinanceDraftRecordSchema does not relate receipt action to row state.

A second gap needs no parent mutation: INSERT a fresh committed operation for an existing current revision, omitting its event. The operation lineage trigger permits it; no deferred operation constraint runs. Receipt lookup then returns FINANCE_DRAFT_OPERATION_UNRESOLVED for a row labelled committed. Prepared/unknown rows deliberately lack events, but that does not justify an eventless committed native receipt.

The supported service writes the correct action and matching snapshot atomically; no HTTP route accepts operation rows, event rows or caller-selected outcome. Thus this is an incomplete advertised SQL invariant under ordinary privileged DML, not a demonstrated HTTP exploit. The counterexamples have not run on PostgreSQL. Direct DML also does not acquire the canonical audit lock or require an audit row; the application writer remains the actual audit authority.

Minimum forward-only remedy: make the deferred native guard validate expected action against INSERT/save/delete transition and its corresponding event payload/version. Require committed native operations to have their one matching event at commit; retain deliberate non-native unresolved statuses only behind their own future writer contract. Enforce revision-1 creation if SQL promises it. Either verify content commitments with the same versioned canonical format or explicitly document them as application-authored commitments; digesting jsonb::text is not equivalent to canonicalExecutorJson. Restrict unsupported mutation privileges rather than claiming arbitrary DML is authenticated native delivery.

Unchecked tests must attempt live-save/delete-receipt substitution, create-at-noninitial-revision, mismatched event snapshots/hashes, eventless committed operations, foreign scope/revision and missing last receipts. Each rejected transaction needs full post-rollback readback. A happy-path service test alone does not prove those constraints.

## Actual lock order and isolation boundary

| Path | Order and scope visible in source |
| --- | --- |
| Namespace first-use | namespace.ts:34–40: endpoint exclusive advisory, absent-row lookup/create, validate, commit. Warm initialization reads without taking the existing setting row FOR UPDATE. No provider I/O under this transaction. |
| Operator namespace transition | namespace.ts:51–64: setting row FOR UPDATE, endpoint exclusive advisory, reread/CAS, update; original SQL :73 retires bindings. No draft-team or audit lock. |
| Canonical binding admission | binding.ts:14–34 and packages/team-admin/src/comms-customer-authority-lock.ts:9–16: comms-crm:<org>:<team> advisory, endpoint shared advisory, authority FOR SHARE, then active-binding read/retire/create. These are separate transactions from later draft writes. |
| Draft preliminary receipt/readback | receipts.ts:28–32: finance-drafts:<org>:<team> advisory, exact org/team/actor/key lookup, transaction ends. The row snapshot is not held into preflight. |
| Supported draft save | fence.ts:9–24 then service.ts:81–129: endpoint shared advisory; each resolved authority FOR SHARE, binding FOR SHARE and current checks; draft-team advisory; exact-key/revision reads; access/file rechecks; draft row mutation; operation; event allocation; organisation audit-chain advisory and insert; commit/deferred checks. |
| Supported draft delete | service.ts:78–129: draft-team advisory, key/revision/unresolved checks and access, draft row update, operation/event, audit-chain advisory; no CRM/namespace fence. Its SQL binding trigger returns early when deleted_at is non-null. |
| Direct draft UPDATE | Explicit/implicit draft row ownership, binding-share trigger, draft-team advisory trigger. Same-kind trigger names order binding_fence before write_guard; DDB-04 uses an explicit prior row lock, so it does not depend on that ordering for row ownership. |
| Direct authority identity UPDATE/DELETE | Authority row ownership then retirement UPDATE of bindings; no draft-team/admission lock. A supported draft's authority and binding shares order it before/after retirement. |
| Native audit | packages/db/src/audit-chain.ts:103–115 and :126–173: audit_chain:<org> exclusive advisory, chain tip read, monotonic timestamp/hash and row insert, held until the enclosing native transaction commits. |

Draft writes never acquire comms-crm after the draft-team lock. Their CRM resolver may use the canonical binding transaction before the commit transaction; those earlier locks have ended. Do not draw a lock cycle by treating all resolver calls as one long transaction.

At the inspected default READ COMMITTED design, supported saves/deletes serialize by team; a waiter rereads committed key/revision state. Reference shares prevent authority/binding retirement from passing a local save fence. Namespace-exclusive transition waits for those shared fences; if retirement wins first, a new reference-dependent save refuses. Retained get/list/receipt/delete do not require CRM resolution.

The transaction code does not set isolationLevel or implement serialization/deadlock retries; packages/db/src/index.ts:181 and :265–272 forwards maxWait/timeout only. Live isolation/version were not queried. The earlier REPEATABLE READ authority-ABA hypothesis in foundation-database.md remains conditional and unchecked, not newly fixed or demonstrated. Pin/document the supported isolation for every participating writer, or separately test stronger-isolation behavior. Lock acquisition does not refresh a REPEATABLE READ snapshot.

These are code inferences using PostgreSQL's [row/advisory locking rules](https://www.postgresql.org/docs/17/explicit-locking.html), [trigger ordering/deferred behavior](https://www.postgresql.org/docs/17/trigger-definition.html) and [snapshot/sequence behavior](https://www.postgresql.org/docs/17/transaction-iso.html). Sequence allocation may leave rollback gaps. A team lock orders supported committed draft events within that team, not wall-clock physical commits across the organisation.

## Supported interleavings, rollback and outcome truth

| Case | Source conclusion; remaining evaluation |
| --- | --- |
| Same actor/org/team/key, already committed | Current action authority is required; hash equality returns original receipt without CRM. Changed input conflicts. DDB-01 qualifies the claimed freshness; DDB-02 qualifies concurrent arrival before receipt visibility. |
| Same key, different actor/org/team | Separate UNIQUE (organization_id, team_id, actor_id, key) domains, not authority impersonation. A second native mutation of the same draft still needs its current expected revision. Test permitted actors independently, including receipt non-disclosure. |
| Canonical input | receipts.ts:6 hashes canonicalExecutorJson of {action:'write' or 'delete', body: parsed strict input}. Object-key order is ignored; decimal text, commercial whitespace, provenance, expected revision, draft ID/key and action remain exact. Original request hash precedes server refresh of accepted observedAt. It commits accepted intent, not a promise every stored byte equals the input. |
| Two creates, distinct keys, same draft ID | Team lock plus inner expectedRevision 0 check permits one creation; the loser refuses. The global UUID PK also prevents a foreign team's collision from replacing the existing row; generic failure reveals no foreign content. |
| Concurrent distinct-body saves at revision R | One revision R+1 commits; the other refuses stale. A new key cannot bypass CAS. No process-local lock is the only barrier. |
| Save versus delete | Delete-first prevents resurrection; save-first makes the old delete stale. Retry deletion requires an explicit current revision/new accepted attempt. The paused-CRM test covers only delete-first. |
| Authority/endpoint replacement | Reference checks are inside the native transaction. Save-first commits original evidence and retirement follows; retirement-first refuses new save. Mapping/authority observation changes invalidate a pending save without redefining durable client identity. No distributed CRM transaction is claimed. |
| Same-body retry after CRM failure | Existing visible receipt replays without source reads. A still-unseen duplicate may fail source work before replay: DDB-02. Retained reads and deliberate delete remain independent of CRM. |
| Failure after draft/operation/event, before audit/commit | Enclosing interactive transaction and deferred FK/guard should roll back all native rows. Sequence values can be consumed. Must inject audit/deferred failures and inspect exact state; no such fault test ran here. |
| Process crash before commit | PostgreSQL transaction abort should leave no committed receipt/effect. Null readback allows only exact local retry, never a new provider dispatch inference. Real process/connection termination remains untested. |
| Commit followed by response loss | GET receipts/:key can recover the committed immutable result under current view permission. It waits behind an actual writer only once that writer owns the team lock; it cannot wait for source work not yet admitted. A null response can race a later commit, so retry retains the same body/key. |
| Later edits/deletion after an old success | Old receipt remains success for its original revision, not the current draft state. get reload determines current content; deleted IDs stay gone. Replaying the original create after deletion is historical success, not resurrection. |

Database receipt uniqueness and hashes provide duplicate barriers; they are not current authority, current document state or proof of an external outcome. No operation mutation endpoint, provider dispatch, bounded recovery worker, outcome lookup, successor resolution or Needs attention surface exists in this tranche.

## Archive, held deletion, retention and namespace teardown

The following distinctions are delivery conditions, not claims of a new legal requirement or an existing permanent-delete HTTP regression.

1. Supported team archive is UOA-owned and held. docs/testing/team-archives.md:3–7, :24–41 and :47–50 requires ARCHIVED/deletion_held, access withdrawal and retained evidence, not physical row deletion or a purge timer. api/src/routes/team-archive.ts:57–61 and :76–79 invokes UOA and source withdrawal; it does not delete local Team/Organization rows. Consequently the draft RESTRICT FKs do not themselves block this operation. DDB-01 is the concrete missing in-flight authority fence.
2. Local hard teardown changes once a draft exists. Draft SQL :5–6 uses RESTRICT and :119–123 unconditionally rejects hard draft deletion; :115–118 rejects operation/event UPDATE/DELETE. The older binding guard at 15000:18–23 permits owner lifecycle cascades only once an owner is absent. That older allowance cannot make a parent delete succeed through a new draft's RESTRICT FK. A deleted/tombstoned draft still blocks it. No production physical team/org/user-delete caller was found in api/src, packages/team-admin/src or packages/runtime/src, so do not call this a reproduced supported archive/account-delete regression. Inventory any external maintenance lifecycle before enabling it.
3. Deliberate draft delete is not content erasure. service.ts:102–108 retains content, preview and referenceObservations while setting deletedAt. Prior save events retain accepted names, delivery addresses/emails/phones, tax/address values, terms and file locators; event SQL :117–118 makes them immutable. Correcting PII in the current draft creates another retained copy. Actor metadata is stable UUID/subject, not copied UOA profiles, and has no User FK that would cascade away attribution.
4. The draft guide explicitly defers policy. docs/testing/finance-drafts.md:220–223 and :273–282 admits no legal archival/erasure policy and no evidence-erasure route. architecture.md:38–42 permits accepted draft content but gates jurisdictional evidence/hold rules before issuance; operations.md:57–63 requires distinct minimal barriers, payload lifetime and an authorised retention/hold impact report before namespace deletion. Permanent content immutability is not itself that lifecycle contract.
5. Priority P2 operational decision: define the supported draft-content retention/PII lifecycle and how it interacts with held archive, later hold release and any future authorised account/org/team teardown. Until then, disclose that tombstone deletion retains all historic commercial content and keep payload erasure/namespace teardown unavailable. A remedy needs a later migration and authorised retention writer that separates erasable content from minimal immutable duplicate barriers, respects holds, records a sanitised impact/audit result and permanently retires the namespace. Do not simply drop guards or turn every FK into CASCADE. Do not invent a legal retention duration; the plan's 30-day temporary encrypted-intent proposal is neither a draft-content rule nor a legal invoice duration.
6. Namespace reset/retirement is not teardown. The finance.crm-namespace setting cannot be ordinarily deleted; explicit transitions retain bindings and draft evidence. The schema has no implemented permanent namespace-teardown/retirement registry or admitted purge writer. REC-008 teardown/recreate/replay remains unchecked. New namespace generation must never become a rationale for replaying an old uncertain dispatch.
7. Unknown outcomes are reserved, not recovered. The only production operations here are atomic committed native draft operations. The raw unknown sentinel in finance-drafts-races-db.test.ts:102–118 deliberately cannot be updated to not_applied. That proves refusal/barrier behavior if run; it delivers no reconciliation, successor attribution, expiry/hold policy or crash recovery for providers. Before any external writer uses those states, ship append-only resolution evidence and the supported lookup/attention path specified in operations.md:49–63.
8. File ownership remains with FileService and its original holder. files.ts:7–27 stores/reads no storage URL and creates no second byte copy; Finance history is not an independent legal file archive. Source deletion/revocation may remove byte access while document transcription persists. A bare evidence UUID is not a retention hold.
9. Durable state must outlive worktrees. docs/standards/local-state.md:8–24 applies to any coordinator database/blob artifact. The fixture intentionally retains guarded history and disconnects at api/test/finance-drafts-fixture.ts:60–62; use only the reserved disposable database with an external durable cluster/log location. Do not move production/development data into this review checkout or reset shared state to make tests pass.

The held archive can remain supported without pretending erasure is supported. Conversely, indefinite immutable draft payload cannot be treated as a completed account/namespace retention lifecycle. Require an explicit accepted boundary and test that boundary before expanding the capability.

## Authored tests: real overlap versus names

All entries describe test source, not executions by this reviewer.

| Test path/lines | What it actually challenges if run | Missing proof |
| --- | --- | --- |
| api/test/finance-drafts-races-db.test.ts:17–30 | Two service objects concurrently call exact-key create; assertions require one non-replay and one operation/event. | Both use f.deps and one PrismaClient, not separate pools/processes. Promise.all permits overlap but has no gate proving both empty lookups or transactions overlapped. This can pass under a serial schedule and miss DDB-02. |
| Same :31–42 | A helper transaction holds the exact advisory key while receipt() is invoked. | setImmediate plus readFinished=false does not prove SQL lock contention. The holder performs no native mutation; the receipt was committed before the blocker started. It is not a lost-response-during-commit or process-restart test despite the broad title. |
| Same :45–74 | Competing create/save promises, CAS winner count, sequential tombstone/replay/no resurrection and immutable edit/delete refusals. | No backend wait evidence or controlled same-key/different-body overlap; no save-first delete race, fault rollback or deferred-invariant corruption. |
| Same :76–100 | An explicit resolver barrier guarantees pending save overlaps completed delete, then separately direct authority replacement. Inspects refusal and unchanged native revision/count. | These are genuine supported-service interleavings at the source-I/O seam, but do not hold simultaneous native commit transactions. The second phase changes connectionRef, not installation namespace, despite the test title. |
| Same :121–137 | Explicit resolver barrier; local Finance create rule changes to deny before pending save resumes. | Genuine policy-change ordering. It does not revoke UOA assurance, archive a team/org, expire admission or consume current authority, so it does not prove DDB-01 closed. |
| Same :102–118 | Direct unknown sentinel blocks delete; operation update/delete refuses. | No provider operation or supported unknown resolution. The raw failed draft UPDATE also lacks a fresh last receipt/event, so that rejection alone does not isolate which deferred guard fired. |
| api/test/finance-drafts-db.test.ts:10–48 | Real route handlers over Fastify injection, real database metadata and synthetic canonical CRM; retained reads/replay during CRM denial, no issue route, Finance view denial. | Actor/super-admin admission and provider responses are fixtures; not live HTTP authentication, UOA revocation, crash or namespace recovery. |
| Same :50–75 and :77–100 | Principal/sibling-team/ambient-project restrictions and current original-holder file denial. | The other principal has no Finance view grant, so its receipt denial does not independently prove own-key namespace isolation for two permitted principals. FileService returns synthetic bytes; no storage-accounting/physical-source deletion test. |
| api/test/finance-drafts.test.ts:35–58, :61–68 | Provenance/party reassignment and canonical-hash examples, ambient-scope removal. | Unit assertions, not transaction/fresh-custody coverage. The reassignment fix at 6cc0689bc5288a86f1127749d4f97df4e02e3faf is already present. |
| api/test/finance-clients-namespace-db.test.ts:14–60 | Explicit setting row lock plus pg_blocking_pids observation forces the operator to overlap the direct writer before release. | This genuinely proves a database wait edge if executed, for the fixed namespace lock order only. It does not test draft-row DDB-04. |
| Same :62–83 and :87–115 | Stale-CAS metadata recovery while CRM fails; malformed-write and binding-delete refusal; physical team cascade without a draft. | No actual transport loss or concurrent stale callers; no draft-bearing archive/hard teardown. Does not resolve later receipt/retention boundaries. |
| api/test/finance-clients-binding-db.test.ts:95–140 | The earlier review identifies two ungranted advisory waiters before release and one replacement binding. | Genuine binding-transaction overlap if executed, not cold namespace initialization, draft transaction overlap or owner teardown with drafts. |

## Focused unchecked work for the coordinator

These are review-local tasks, not new central case IDs. All remain unchecked.

- [ ] R01: real admitted UOA actor, both archive/revocation-winning and draft-winning orders; save after a paused CRM read and delete after a team-lock wait. Assert no post-withdrawal mutation/receipt/event/audit, current read/replay refusal as required, no sibling impact, and no local lifecycle copy. Include expired receipt and unavailable refresh, organisation membership loss, local-mode deactivation and proof-custody revocation.
- [ ] R02: force both empty exact-key lookups and the DDB-02 preflight window using separate clients. Cover identical create/save/delete, changed body/key/action/expected revision, source denial and binding retirement after one exact success; require one truthful original receipt or the correct non-replay refusal.
- [ ] R03: observe actual PostgreSQL wait edges for two-replica same-team writes/readback, both save/delete orders, authority update/delete and endpoint retirement. Do not infer simultaneous transactions from Promise.all or setImmediate alone.
- [ ] R04: execute DDB-04's explicit row-before-trigger schedule; capture SQLSTATE/backend wait edges, then prove the chosen writer/privilege boundary prevents it. Include bounded failure recovery without manual row edits or cancelled work.
- [ ] R05: adversarial deferred/FK/lineage checks from DDB-05, missing operation/event, changed identity/revision/last receipt and resurrection. Inspect full post-rollback rows, not just assert.rejects. Check constraints after commit, not only inside the transaction.
- [ ] R06: fail after native row, receipt, event and audit stages; fail the deferred constraint at commit; terminate a writer connection before commit and after commit/before response. Restart through supported interfaces, inspect original key/history/audit chain and allow only exact retry.
- [ ] R07: two permitted principals reuse one UUID key in the same team; repeat across teams/orgs and native draft IDs. Verify isolation and no receipt disclosure, exact changed-body refusal and stable subject attribution without copied identity fields.
- [ ] R08: reproduce/fix DDB-03 with the pinned Zod runtime and valid current/stale CAS while CRM is unavailable; then cold first-use initializer races with same/different endpoints and direct insert; run the prior Q01/Q02/Q08/Q12/Q13 upgrade/isolation cases as applicable. Capture actual isolation on every connection. Do not delete the global setting to fake a fresh install.
- [ ] R09: create/save/delete drafts with accepted PII and linked files, then complete supported held team archive with lost-receipt recovery. Verify access stops, retained payload/barriers and original-holder bytes follow their separate contracts, sibling teams work and no erasure is falsely reported.
- [ ] R10: obtain an explicit retention/hold/teardown decision and authorised impact report. Test hold refusal/release, content erasure if supported, terminal namespace retirement and old-key replay after recreation. Until a writer/policy exists, verify capability absence; retain REC-008 as unchecked.
- [ ] R11: run the existing focused test:finance-clients then test:finance-drafts Turbo tasks sequentially, schema/API filters, exclusive migrated clients_finance database, DATABASE_URL, TZ=UTC and supported encryption ring. Record actual pass/fail/skip counts and exact source revision; use no ordinary overlapping glob and no shared install reset.

## Exact public interfaces retained

- createFinanceDraftService({prisma, fileService, crmEndpoint, clients:{resolve}}): list(actor, query), get(actor, draftId), save(actor, FinanceDraftWrite), delete(actor, FinanceDraftDelete), receipt(actor, key), file(actor, draftId, attachmentId).
- FinanceDraftWrite: contractVersion:1, key UUID, draftId UUID, expectedRevision nonnegative safe integer, strict content. Create expects 0. Delete has contractVersion:1, key, draftId and positive expectedRevision.
- HTTP GET/PUT/DELETE /api/finance/drafts/:draftId; GET /api/finance/drafts; GET /api/finance/drafts/receipts/:key; GET /api/finance/drafts/:draftId/files/:attachmentId. Route body/path IDs must match, JSON/origin mutation guard applies, responses are private/no-store and use the existing data envelope except streamed files.
- Committed receipt: operationId, key, contractVersion, inputHash, draftId, revision, action create/save/delete, outcome committed, committedAt, eventSequence string, actor stable id/nullable subject. It is not a provider outcome or proof of current draft content.
- Readback is current actor's exact org/team/key namespace; permitted detail includes the separate lastSavedReceipt attribution. There is no assistant/WebMCP/provider-effect interface in this tranche.
- FinanceDraft/FinanceDraftOperation/FinanceDraftEvent are mapped to finance_drafts/finance_draft_operations/finance_draft_events; Prisma schema.prisma:16530–16598 explicitly uses NoAction updates and matches the deferred last_receipt FK. SQL deploy/drift still needs execution.
- The machine-only foundation is not P2 surface delivery. docs/testing/finance-drafts.md:3–8 and :118–123 requires later shared inventory/detail doorways from Finance home and client context. No UI change is made or visually accepted by this review.

## Checks actually run

Executed on Minis against the exact base plus this report:

- Read-only Git path/status/branch/HEAD/history/blob/submodule checks and targeted ripgrep source searches. The existing executor submodule was present at 7939fa6b156cd010541181f07a9f81eea91a9660; no submodule update was needed or run.
- Node stripTypeScriptTypes syntax transforms for 15 selected draft/client/schema/test files, in memory only. This is syntax parsing, not semantic typecheck, Prisma validation or a build.
- Direct in-memory source smoke through the installed Node executable: three retry control-flow schedules; ten canonical commitment/key-scope assertions; one revoked-actor access scenario with zero custody reads; namespace read/current-CAS/stale-CAS checks using existing Zod v3 compatibility runtime. Schema/policy/database/admission/locks were controlled substitutes as described above. No package runner, actual HTTP, SQL, provider or archive request was executed.
- Read-only PostgreSQL documentation lookup for locking, triggers and isolation, plus exact Zod 3.25.76 source inspection for strict pick semantics. No browser automation or application tab was opened.
- git diff --cached --check passed; the staged file list contains only this report. node --max-old-space-size=128 scripts/lint-markdown-structure.mjs passed for 1,333 tracked Markdown files. Review-structure checks found five findings, eleven unchecked review-local tasks and the unchanged 117 unchecked central cases.

One initial in-REPL dynamic-function smoke attempt was refused because code generation is disallowed in that REPL context. The ordinary installed Node execFile fallback completed the bounded source checks; no files or build outputs were emitted. Two runtime-introspection attempts found that process/node:process is unavailable in the REPL; no environment/secrets were printed.

Not run: dependency installation, package/Turbo tests, SQL or migration application, Prisma generation/validation/drift, database/advisory-lock observation, live authenticated HTTP/UOA/CRM, process-crash/real response-loss recovery, storage accounting, browser/native flows, legal retention or provider reconciliation. No heavy reservation was acquired.

Only this report changes. All 117 central acceptance cases remain unchecked; evaluations.md, build-progress.md and shared gates remain untouched. The coordinator must reproduce or explicitly dispose the findings at its current integrated revision before claiming delivery.
