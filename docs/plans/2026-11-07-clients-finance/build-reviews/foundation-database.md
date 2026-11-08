# Foundation database and concurrency review

Do not mark the immutable client-binding lifecycle accepted yet. This review found four source-level defects: a namespace lock-order inversion, incomplete lost-response recovery, malformed namespace generations that disable supported recovery, and a delete/reinsert hole in binding-history immutability. Each needs the unchecked database evaluation below. No SQL, migration, package suite or person-facing flow was executed by this reviewer.

## Revision, authority and scope

- Reviewed base and initial HEAD: e01aa6a93b35365aeb3f83489650cd73ef46b2e5.
- Assigned absolute worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-cb5aba30.
- Branch: t3/review-client-binding-concurrency. Initial git status was clean, confirmed before writing.
- Host: Minis, Windows. Only this report is authored. No product edits, central evaluation/build-progress edits, subagents, PR, merge, dependency installation, server, browser, native build or database job.
- The parent owns integration and resources. Its Maxis checkout/reservation was not used.
- The migration was already committed in a7841ecbbb52583b88d48220120621d7c81692bc. Fix SQL through a forward migration; do not edit 20261108010000. Unshipped TypeScript fixes can change their source files in the owning implementation tranche.
- Read AGENTS.md, all eight requested plan documents, clients-finance-reference.md, relevant testing/migration standards, and the implementation/test sources below. Used the internal [Unslop skill](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md), blob 354fe6c1020d41673b3615a80cd2da2f74339f18. UI design is outside this report's scope.

Severity P2 means a concrete availability or database-invariant problem under the stated interleaving; it does not mean an observed production incident or an unauthenticated exploit. Findings involving direct DML explicitly state that condition. SQL observations remain unchecked.

## Findings

### DB-01 — P2: direct namespace writers and the service acquire locks in opposite orders

Locations: api/src/services/finance-clients/namespace.ts:47 and :53; api/prisma/migrations/20261108010000_finance_client_binding/migration.sql:66 and :78.

The service holds the exclusive endpoint advisory lock before updating the installation setting. A direct writer can already hold that setting's row lock when the row trigger requests the same advisory lock.

Reproducible two-session order, starting with a valid namespace setting:

1. D begins a transaction and selects the finance.crm-namespace installation_settings row FOR UPDATE.
2. S starts transitionFinanceClientNamespace. It obtains the endpoint advisory lock, reads the still-committed namespace, then waits updating D's locked row.
3. D updates its locked row to a fresh valid namespace UUID and endpoint. The BEFORE UPDATE trigger waits for S's advisory lock.
4. S waits for D; D waits for S. PostgreSQL must abort a participant. A plain direct UPDATE can reach the same row-lock-before-trigger order; the explicit row lock makes the test deterministic.

Outcome: no mixed namespace is committed, but an otherwise valid transition/direct metadata write fails. No retry is implemented here; service errors become FINANCE_CLIENT_UNAVAILABLE through api/src/services/finance-clients/errors.ts:25. The database rollback protects integrity, not availability.

Minimal fix: establish one lock order for updates of the existing setting. Locking that row before the exclusive advisory lock in the transition service is a small option compatible with the current row trigger; reread/recheck CAS after acquiring the required locks. Audit initialization separately because the row may not exist. Do not remove the namespace fence. SQL changes, if chosen instead, require a forward migration.

Boundary: no generic HTTP writer for this key was found. The existing direct installation-setting writer in packages/team-admin/src/model-tiers-installation.ts:124 pins another key. This is a direct-DML/concurrency defect in the advertised database boundary, not evidence that ordinary members can mutate the setting.

Unchecked SQL evaluation: Q04 must establish both waits with backend IDs/pg_locks, observe the current failure, and then show the fixed order completes or rejects stale CAS without a deadlock.

### DB-02 — P2: a lost transition response cannot always recover its new generation

Locations: api/src/services/finance-clients/namespace.ts:50–51; api/src/services/finance-clients/service.ts:44–46 and :85–88; docs/testing/clients-finance-reference.md:115–117.

The guide says rereading capabilities recovers a lost transition response. That works for an endpoint mismatch, because readFinanceClientNamespace attaches the persisted namespaceId. It fails when the configured endpoint matches the persisted one and CRM preparation/catalog fails. The stale-CAS error also omits the current ID even though the valid row has just been read.

Reproducible supported-interface order:

1. Capabilities returns namespace N1 at endpoint A.
2. An authorised operator deliberately resets A to a fresh N2 at the same endpoint; the transaction commits, but its HTTP response is lost.
3. DeepCRM catalog reads are unavailable, a realistic condition during a reset. Capabilities reaches the matching N2 setting, then provider.catalog throws. The result is unavailable with no namespaceId.
4. Retrying the original transition with expectedNamespaceId=N1 returns FINANCE_CLIENT_NAMESPACE_CHANGED, also with no N2.
5. The operator cannot make a new supported CAS transition to recover the installation until an unrelated CRM read succeeds. The same problem can follow a lost A→B transition once configuration already points to unavailable B.

Outcome: duplicate rotation is prevented, but recovery metadata depends on the source whose failure may require recovery. No customer identity or financial effect is corrupted.

Minimal fix: for a valid current setting, include its namespaceId in the existing stale-CAS FinanceClientError. The current error-details schema and route serializer already support it (packages/schemas/src/finance-clients.ts:18–19; api/src/routes/finance-clients.ts:33–34). Preserve live human/super-admin/selected-team/CSRF admission and refuse the stale operation. This needs no new settings UI, provider request or automatic rotation.

Unchecked SQL/API evaluation: Q06 must commit a transition, lose its response, keep the provider unavailable, and recover N2 through the admitted local metadata interface without another rotation. Assert N1 stays stale and the retirement transaction happened once.

### DB-03 — P2: the namespace trigger admits malformed generation IDs that supported code cannot repair

Locations: api/prisma/migrations/20261108010000_finance_client_binding/migration.sql:67–71 and :78; api/src/services/finance-clients/namespace.ts:7, :25–26 and :49–51.

The trigger checks that two JSON text extractions are non-null, that the new generation differs, and that its text does not match retained bindings. It does not validate a UUID or the saved object shape. It also does not run on INSERT.

Reproducible direct-writer order:

1. Start with a valid setting and active bindings.
2. A direct InstallationSetting update writes value {"namespaceId":"not-a-uuid","endpoint":"https://api.deepcrm.live/mcp"}.
3. Both required text values are present, the generation differs, and no UUID column rendered as text can equal not-a-uuid. The trigger permits the update and retires every active binding.
4. Every Finance read now fails Namespace.safeParse. The transition service also refuses before it can replace the malformed row; its request schema accepts only UUID expectations.
5. Ordinary capabilities/transition calls cannot repair this committed state. A malformed initial INSERT has the same admission gap, without prior retirement.

Outcome: installation-wide Finance client availability is lost through ordinary DML accepted by the new trigger. Reads fail closed; this is not evidence of foreign CRM data exposure. Adding an extra JSON property similarly passes SQL and fails the strict runtime parser. Invalid endpoints have additional canonicalization/mismatch consequences.

Minimal fix: add forward database validation for the finance namespace key on INSERT and UPDATE, including rename into that key, consistent with the supported saved shape and UUID/endpoint contract. Reject malformed data before retiring bindings. If invalid rows already exist, use an explicit admitted repair with a comparison against the actual stored state and fresh generation/retirement; do not delete or silently reinitialize them. Updating validation cannot retroactively recover an already invalid row.

Unchecked SQL evaluation: Q08 must try malformed UUIDs, missing/null/wrong-type fields, extra properties, invalid URLs and initial inserts. Assert failed writes leave both setting and retirement history unchanged, and exercise the supported guarded repair for an intentionally seeded invalid row. No such check ran here.

### DB-04 — P2: DELETE followed by INSERT bypasses binding-history immutability

Locations: api/prisma/migrations/20261108010000_finance_client_binding/migration.sql:42–54; api/prisma/schema.prisma:14378–14393.

The immutable trigger covers UPDATE only. Neither it nor the primary/partial indexes prohibit direct deletion of a retained generation and reinsertion with the same ID. The model exposes the ordinary Prisma delete/create delegates. Owning org/team cascade deletion is deliberately allowed; deleting a generation while both owners remain is a different operation.

Reproducible DML sequence:

1. At endpoint A, create binding G1 and copy a client reference.
2. Transition to B, where the provider can reuse the same native object/record IDs. Discover current binding G2. G1 is correctly retired.
3. A direct metadata writer retains G2's metadata, deletes G1 and G2, then creates a row with id=G1 and G2's authority/namespace/hash/owner metadata.
4. No UPDATE trigger fires. The primary key is free; the single-active constraint is satisfied.
5. With deployment configuration at B, financeClientBindingFor finds active G1 with the current B commitment. The old G1 URL can now pass the expectedId check and resolve B's reused IDs.

Outcome: a retired reference can be rebound, and retained history disappears. This requires a writer with DELETE/INSERT rights; live database grants were not queried, and no current HTTP binding-delete path was found. It is an enforcement hole in the promised immutable database history, not a demonstrated user-authorisation bypass. Disabling triggers, dropping tables or superuser tampering is not needed for the sequence.

Minimal fix: a forward migration must reject binding DELETE while its owning org/team still exists, while preserving the documented owner-lifecycle cascade. Check parent existence/lifecycle explicitly; do not use an unconditional delete ban or assume pg_trigger_depth alone proves an authorised cascade. Keep the authority relationship without a cascading FK so authority deletion still retires rather than erases history.

Unchecked SQL evaluation: Q09 must demonstrate the current delete/reinsert hole, then require direct deletion/reuse refusal while normal owner cascade remains possible. Verify no historical ID can be reintroduced under another commitment through the supported application DML boundary.

## Actual locks, schema semantics and isolation assumptions

The following is source reasoning, not a database pass.

| Path | Actual order and boundary |
| --- | --- |
| withCustomerAuthorityLock | packages/team-admin/src/comms-customer-authority-lock.ts:9–16 opens an interactive Prisma transaction, takes pg_advisory_xact_lock(hashtextextended('comms-crm:<org>:<team>', 0)), then runs the callback; default timeout is 15 seconds. It does not request an isolation level or retry a transaction. |
| Binding admission | binding.ts:14–34 takes that exact team lock, endpoint shared advisory lock, reads the saved namespace, locks the mapped comms_crm_authorities row FOR SHARE, rereads it, compares namespace commitments, then reads/retires/creates binding metadata. The row lock is held through commit. It is FOR SHARE, not the weaker FOR KEY SHARE. |
| Initialization | namespace.ts:33–39 takes the endpoint exclusive advisory lock, finds/creates the setting and validates its endpoint. Even a warm read runs this short exclusive transaction before the binding transaction. No external call runs inside it. Default Prisma transaction timeout applies, not the helper's explicit 15 seconds. |
| Service namespace transition | namespace.ts:46–57 takes endpoint exclusive advisory lock, reads/compares expected generation, writes a fresh UUID and canonical endpoint; the trigger retires all active bindings in the same transaction. |
| Direct authority UPDATE/DELETE | Migration :22–40 runs under the authority writer's row lock and retires its active bindings. It does not take the team/endpoint advisory locks. A Finance reader's FOR SHARE is the protection against those direct writers. |
| Direct namespace UPDATE | Row lock precedes the row trigger's endpoint exclusive advisory lock, then its binding-retirement UPDATE. DELETE/key rename out of the finance key raises. A rename into it and an INSERT do not encounter this trigger. |
| Owner cascade | Finance binding organization_id and team_id have separate ON DELETE CASCADE FKs. authority_id intentionally has no FK. The selected team's organization is checked by the service; the binding table alone does not have a composite team/org ownership constraint. This review found no service path manufacturing an inconsistent owner pair. |
| Mapping | Prisma @@map names and mapped namespace columns match the raw SQL: comms_crm_authorities, installation_settings, finance_client_bindings, endpoint_namespace_id, namespace_hash, retired_at. UUID parameters in SELECT FOR SHARE are explicitly cast. Prisma supplies binding UUIDs; raw SQL inserts must supply id because this table's SQL id has no database default. |

PostgreSQL's [row-lock rules and deadlock handling](https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-ROWS) explain why FOR SHARE blocks both namespace-field UPDATE and DELETE, and why inconsistent lock orders can abort a transaction. Advisory locks do not independently constrain arbitrary table writers. The review applies these semantics to the code above; none was measured on the assigned database.

READ COMMITTED is a required assumption for these source conclusions. The helper and namespace transactions leave isolation to the database; packages/db/src/index.ts:265–272 does not set it. The checked-in local/production Compose images are PostgreSQL 16/17 respectively; their live version and isolation settings were not queried.

At READ COMMITTED, a statement after waiting for the advisory lock can see the preceding transaction's commit. The migration functions are implicitly VOLATILE, so their internal queries get the relevant fresh snapshots; do not incorrectly infer that a retirement query must use an earlier outer statement snapshot. See [transaction isolation](https://www.postgresql.org/docs/17/transaction-iso.html#XACT-READ-COMMITTED) and [function volatility](https://www.postgresql.org/docs/17/xfunc-volatility.html). This is a documented semantic premise, not observed coverage.

Stronger isolation must not be assumed safer without testing. For example, direct writer D can establish a REPEATABLE READ snapshot before a binding exists; reader R then creates it and commits; D changes authority A→B→A. The authority row itself was not changed by R, so D can update it, but its trigger's binding UPDATE can miss R's snapshot-invisible row. The old generation may remain active despite the advertised no-read ABA retirement guarantee. Concurrent initializer transactions can instead meet uniqueness/serialization failures. Either pin/require the supported isolation for all participating writers, or implement and test a protocol that also handles the other isolation levels. This conditional configuration risk is not counted as an observed defect on default READ COMMITTED.

### Owner cascade: additional availability interleaving to reproduce

Locations: binding.ts:19 and :33; migration :12–15 and :39–40; schema.prisma:14419–14420.

R can hold the authority FOR SHARE before inserting its binding. D can hold the owning organization row FOR UPDATE, then start its cascading DELETE. R's new binding needs its parent FK lock and waits for D. D's authority cascade needs an incompatible authority lock and waits for R. The same pattern is possible for team deletion. PostgreSQL aborts a participant; it cannot commit an orphan binding.

Use an explicit parent-row lock before DELETE to make this order deterministic in Q05. The fixture cleanup invokes organization.delete at api/test/finance-clients-fixture.ts:106; no production direct .team.delete/.organization.delete caller was found in api/src, packages/team-admin/src or packages/runtime/src. This is a database lifecycle/cleanup risk, not a claimed current person-facing deletion regression. If this lifecycle must complete without transient failure, acquire parent key-share locks before the authority lock or use a bounded whole-transaction retry. A retry must revalidate the owner and expected binding, never mask a disappeared parent as success.

## Competing orders traced

Abbreviations in this table refer to api/src/services/finance-clients/{binding,namespace,service}.ts and the migration above. Every runtime result is still unexecuted.

| Competing order | Source conclusion and unresolved evidence |
| --- | --- |
| Two first initializers, same endpoint | Both request the same installation-wide exclusive advisory key. At READ COMMITTED, the winner inserts one namespace UUID and commits; the waiter reads that committed row. Different teams still serialize initialization. Existing tests start after capabilities warmed the namespace. Q01 needs a fresh migrated database and two independent clients. |
| First initializer versus a direct setting INSERT | A direct INSERT does not take the advisory fence. If it commits after the initializer's absent-row read, the initializer can lose with P2002 rather than adopt the row; the reverse order makes the direct insert lose uniqueness. This is fail-closed availability, and needs its own direct-writer/first-use evaluation. Rename into a missing finance key has the same admission gap. |
| First initializers, old A/current B configuration | Whichever owns the absent-row initialization first records its endpoint. The other fails endpoint comparison; it must not silently adopt B. The code cannot know which environment variable is the legitimate deployment version. Explicit transition is required. Q02 must exercise both winning orders. |
| Binding creation versus direct authority update | If R gets FOR SHARE first, D waits, then its trigger retires R's committed generation. If D updates first, R waits and rereads the committed row; changed hash rejects the stale authority input. Ordinary non-identity edits preserve the hash. Q03 needs both actual waits. |
| Binding creation versus direct authority deletion | R-first allows creation then D retires it; D-first makes the current authority missing and refuses. No authority FK erases retained rows. Recreation through ensureDeepCrmTeamLink uses a fresh authority UUID. Q03 must distinguish missing from a new generation and inspect history. |
| Authority A→B→A, no reads | Both namespace-field writes trigger retirement. A completed retirement cannot be cleared by UPDATE. Returning the authority hash to A does not revive the old row. This relies on the trigger seeing the generation; the stronger-isolation caveat above matters. |
| Endpoint A→B→A, no reads | Both explicit transitions issue fresh UUIDs and retire bindings, even when no B binding was created. Reusing A's old namespace ID is rejected while its binding history exists. A configuration-only A→B→A that never invokes this protocol is the documented unobservable limit, not a new defect. |
| Existing read versus endpoint transition | If R has the shared endpoint lock first, transition waits and then retires its committed binding. If transition wins, old-endpoint R sees mismatch or rejects its stale expected binding. Provider I/O is outside the lock; finishRead revalidates the binding before returning data. No distributed/provider transaction is claimed. |
| Direct InstallationSetting writer | Valid new generations participate in retirement but reach the opposite lock order (DB-01). Unchanged value does not retire. Malformed values can commit (DB-03). UPDATE from the finance key cannot rename/delete it; INSERT or rename into that key has no matching row-trigger admission. |
| Two service transitions with the same expected ID | Exclusive lock serializes the compare. One can rotate; the other receives stale-CAS 409, without rotating again. Lost-response recovery while CRM is unavailable is DB-02, not permission to use a fresh expectation blindly. |
| Cold link, retired or missing generation | expectedId is checked against the active row and cannot create a replacement. A missing/retired generation refuses before catalog/record reads. A valid active generation does not fall back by name or native ID. Retained old rows are not queried as a success fallback. |
| Namespace setting missing | Initialization may create one once. This is safe on a fresh installation; it is not automatic proof that old bindings belonged to that new generation. Old expected references fail. Ordinary DELETE is prohibited, so unexplained absence with retained history is an operational inconsistency requiring review, not a reason to guess continuity. |
| Namespace setting malformed | Reads return unavailable; transition's parser refuses before CAS. DB-03 describes how allowed direct DML can cause that state and why a guarded recovery path is needed. |
| Failed binding transaction after local retirement | binding.ts:27 may set retiredAt, then :31–32 throws for an old expectedId. The update rolls back. That branch does not durably retire a mismatching row on an unsuccessful cold-link request. It still refuses the link; trigger-driven retirement, when committed by another transaction, survives. No successful replacement is manufactured. Test both distinctions in Q10. |
| Authority/endpoint change rolled back | Trigger retirement shares the writer transaction. Rolling it back restores both the authority/setting and the prior active binding. A rolled-back change was never a committed incarnation; it should not permanently invalidate the link. Q10 needs explicit readback, not a caught error alone. |
| Two active rows | Partial unique index on organization_id/team_id WHERE retired_at IS NULL prevents simultaneous active generations, including direct writers. Retired rows coexist. It does not protect against deletion/reinsertion of history (DB-04), nor prove a commitment represents the current authority. |
| Connection, mapping, schema and token versions | Hash includes authority ID, local org/team, provider, connectionRef, providerAccountId, external org/team and endpoint generation only. Mapping/labels/object-role selection/updatedAt/schema/record/token versions stay outside identity. connectionRef/provider-account change is conservatively identity-changing. Source observations and cursor versions are separate; token refresh alone is not namespace proof. |
| Cross-team locks and teardown | Normal binding requests hold one team's advisory lock and do not request another. Namespace transition holds one global fence and retires all active bindings, without acquiring team advisory locks. Owner-delete and direct multirow writers do not automatically share those orders; Q04/Q05 must cover their waits and rollback. |

## Authored-test audit

The tests contain useful assertions, but their names and existence are not executed evidence.

| Source | What it actually establishes if run | Limits and missing cases |
| --- | --- | --- |
| api/test/finance-clients-binding-db.test.ts:11–52 | Actual authority namespace A→B→A without an intervening Finance read; retained rows after authority deletion; new authority/binding UUID after canonical recreation; immutable UPDATE refusals. | No overlap between direct authority writes and binding creation; no transaction rollback; no owner deletion race; no deletion/reinsertion protection. Assertions on rejected writes do not inspect all resulting history. |
| Same file :54–93 | Actual endpoint transitions through Fastify, endpoint mismatch, stale CAS, setting DELETE refusal, old generation reuse refusal, same-endpoint reset. | Contrary to a literal “without reads” title, :68 invokes capabilities between transitions. It fails during namespace validation, so it does not create a B binding or itself execute binding retirement; the trigger assertion still has value. Add a completely no-request ABA case. No lost HTTP response, simultaneous CAS calls, invalid saved generation or direct-writer overlap. |
| Same file :95–140 | The warm binding is retired, then two helper transactions are deliberately blocked on the exact team advisory key. pg_locks requires at least two ungranted waiters before release. Both return one replacement ID; a direct duplicate active insert must fail P2002. | This genuinely tests overlapping database transactions. It uses one PrismaClient/pool, not two API processes. That is sufficient to challenge this helper's server lock, but does not prove replica startup/configuration or first namespace initialization. No direct authority/namespace writer participates. |
| api/test/finance-clients-db.test.ts:9–64 | Fastify requests with real database metadata and canonical provider adapters over synthetic native responses; exact scope, homonyms, pagination, observed versions, changed cursor observation, token-version stability. | Provider callbacks and actor are controlled fixtures; no live upstream UOA/DeepCRM permission/incarnation proof. Token mutation here is not an actual reconnect. No delayed mutation while a read is between its admission/finish fences. |
| Same file :66–132 | Hidden/missing equivalence, redaction, source failure classifications, empty CRM response, mapping missing-role behavior, live fixture pilot flag removal, legacy provider refusal. | These are not database migration/concurrency tests. They cannot prove no unannounced upstream incarnation changed while IDs stayed identical. |
| api/test/finance-clients.test.ts:36–52 | Unit hash equality/difference and endpoint canonicalization examples. | A hash assertion is not a database trigger test. It does not mutate connectionRef/providerAccountId through the committed schema in an overlap. |

The fixture uses current schema fields with required values for User, Organization, Project, Team and CommsCrmAuthority; no obvious missing required scalar was found. User/owner references are synthetic. InstallationSetting.updatedByUserId has no FK, so leaving its synthetic attribution after user cleanup does not itself fail the present schema. The binding table/model mappings match; the migration's actual deploy/upgrade validity remains unchecked.

api/test/finance-clients-fixture.ts:14–21 admits only a DATABASE_URL whose pathname contains clients_finance and sets six pool connections. The known overlap has one blocker, two contenders and an observer, so that pool is not intrinsically smaller than its barrier. The database-name check is a safety convention, not a reservation or proof of exclusive use.

The focused api/package.json:186 command uses --test-concurrency=1, and turbo.json:11 supplies DATABASE_URL/TZ with cache disabled. That avoids these two Finance files overlapping on the installation-wide setting when this dedicated gate runs alone. The ordinary API test command at api/package.json:82 uses test/**/*.test.ts without that serial limit: pointing it at a database named clients_finance admits both Finance files concurrently and also admits unrelated suites. The name substring alone does not make that invocation isolated. Use the focused serial gate and an actual coordinator reservation, or strengthen fixture admission/separate discovery. Do not cite the ordinary suite's skipped Finance tests as SQL coverage.

Fixture close cascades only its organization/user but leaves the installation setting. Endpoint mutations deliberately retire bindings in other fixtures in that same database. A failed test before t.after is registered can leave setup rows; an overlap assertion failure releases its barrier but does not join all contender promises before cleanup. These are failure-path cleanup risks to inspect during the dedicated run, not reported successful isolation.

## Required unchecked SQL and API evaluations

All entries below are proposals for the parent-owned bounded Maxis verification. They are not new central acceptance IDs and none is checked.

- [ ] Q01: deploy into a fresh exclusive clients_finance database; race two first initializers using separate PrismaClients/connections. Hold/prove contention before release. Repeat same-team binding creation and different-team first initialization; inspect exactly one persisted namespace and one active row per team.
- [ ] Q02: use fresh databases for old-A/current-B first-init races in each order. Assert one winner and explicit mismatch with zero source catalog/record calls for the loser. Never delete an existing namespace setting to fabricate a fresh-install condition.
- [ ] Q03: prove both orders of binding admission versus direct authority UPDATE and DELETE with explicit row-lock barriers. Cover every trigger identity field, including connection_ref and provider_account_id, deletion/recreation, and A→B→A with no Finance call.
- [ ] Q04: run the two-session DB-01 schedule with a valid fresh generation. Capture backend IDs, wait edges, SQLSTATE/Prisma errors, committed setting and all active/retired rows. Test changed/unchanged values and multirow direct writers; after the fix require a consistent lock order.
- [ ] Q05: overlap binding creation with team and organization cascades using parent-row/authority-row barriers. Inspect complete cleanup and no orphan row, and any deadlock/timeout recovery. Repeat with existing active and retired history.
- [ ] Q06: race stale CAS transitions and simulate committed response loss at same endpoint and after deployment to a new endpoint, with provider reads failing throughout. Recover the current local generation without provider success or second rotation.
- [ ] Q07: resolve valid, retired and never-existing binding IDs on a cold request. Count metadata writes and provider calls. Missing/retired references must create no replacement and perform no catalog/record call; changed scope must make no foreign read.
- [ ] Q08: test direct malformed namespace INSERT/UPDATE/rename-into-key and existing-key delete/rename-out refusal; verify failed writes do not retire rows. Exercise admitted recovery from a seeded malformed setting while preserving history.
- [ ] Q09: test every immutable binding column and repeated retirement, direct DELETE/reinsert under another commitment, partial-index uniqueness, and permitted owner cascade. A rejected statement must be followed by exact row readback.
- [ ] Q10: commit versus roll back authority change, endpoint transition and binding mismatch/expectedId refusal. Verify rollback restores only that transaction's effects and cannot undo retirement already committed by another transaction.
- [ ] Q11: ordinary mapping/field/updatedAt/schema/record/token changes preserve the same binding; changed observations invalidate paging as intended. Change a native role mapping and confirm the old native object is refused rather than reinterpreted.
- [ ] Q12: record SHOW transaction_isolation and SHOW default_transaction_isolation on every participating connection. Run default READ COMMITTED schedules, then the explicit REPEATABLE READ stale-snapshot authority ABA schedule above to establish/restrict the supported isolation contract.
- [ ] Q13: generate Prisma from the reviewed schema, deploy all migrations into a clean database and the checked-in upgrade baseline, inspect trigger functions/definitions and pg_indexes/constraints, then compare actual columns/defaults/FKs. Use forward corrective migrations only.
- [ ] Q14: run the documented focused Turbo test:finance-clients gate with an actually reserved exclusive migrated DATABASE_URL, TZ=UTC and correct fixture prerequisites. Record pass/fail/skip counts, prove no accidental ordinary-suite overlap, and inspect cleanup after a deliberate failure.

## Reusable interfaces retained by this review

- FinanceClientRef: organizationId, teamId, provider:'deepcrm', authorityBindingId, nativeObjectId, nativeRecordId. Observed authority/schema/record versions are outside identity.
- financeClientNamespaceHash(authority, namespaceId): SHA-256 over the ordered stable namespace facts in binding.ts:9–12; not an incarnation proof supplied by DeepCRM.
- financeClientBindingFor(prisma, authority, endpoint, expectedId?): immutable-binding metadata admission/refusal. It is not a draft-association commit fence and must not be treated as one after its transaction returns.
- initializeFinanceClientNamespace(prisma, endpoint, actorId); transitionFinanceClientNamespace(prisma, {endpoint, expectedNamespaceId, actorId}); transition returns {namespaceId}. canonicalFinanceCrmEndpoint validates the configured endpoint on the normal path.
- createFinanceClientService(CrmProfileDeps): capabilities(actor), search(actor, query), resolve(actor, reference), transitionNamespace(actor, input). Current-viewer CRM reads reuse existing access and selected-team guards.
- HTTP GET /api/finance/clients/capabilities; GET /api/finance/clients; GET /api/finance/clients/resolve; POST /api/finance/clients/namespace-transition. Existing error details already allow namespaceId, which DB-02 can reuse.
- No issuance, send, payment, provider mutation, legal readiness or learned-model admission is enabled by these interfaces or this report.

## What this review does and does not prove

Source tracing found no default-READ-COMMITTED, supported-HTTP-only order that silently substitutes the latest binding for a missing/retired expected generation. The row/shared/advisory locks and partial index are real mechanisms, not process-local locks. That is a bounded source conclusion, not acceptance or a database pass.

The lack of a native upstream incarnation/restore epoch is already documented at docs/testing/clients-finance-reference.md:44–49 and :121–125. An unannounced destructive restore reusing the same UOA tuple/object/record IDs, or an external A→B→A configuration edit never admitted by this protocol, is unobservable here. Do not confuse that limit with the locally reproducible DB-01–04 defects. Operators must record announced changes through fresh namespace generations.

Executed evidence is limited to read-only Git/source inspection, repository-wide targeted searches, official PostgreSQL semantic references, and the report's whitespace/scope checks. The lightweight node scripts/lint-markdown-structure.mjs check passed for 1,327 tracked Markdown files; git diff --cached --check passed; the staged file list contained only this report. All fourteen Q evaluations remain unchecked. exec_command was denied by the host; Node fs and promisified child_process.execFile with explicit assigned cwd were used. ChatterBox tools were not available, so no identity or board registration was invented. Directed status reports went only to the named parent coordinator.

Database/migration/Prisma-generation/package/SQL/API-runtime/UI checks are unexecuted because this worker has no assigned heavy resource or database reservation. No browser/native check is warranted by this report-only diff. No customer, provider, identity or financial data was mutated. All 117 central evaluation cases remain unchecked and both central register files remain untouched. The parent must execute/dispose the findings and record actual environment, revision and outcomes before claiming lifecycle acceptance.
