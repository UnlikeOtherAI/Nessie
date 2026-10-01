# Complete database ownership and reference contract

Planning only. No isolation implementation, migration, role change or live-data
operation has run. Implementation waits for both Astra and Kimix to approve the
combined amended plan. The authoritative machine-readable inventory is
[relation-integrity-manifest.json](relation-integrity-manifest.json); the original
client/role/table findings remain in [database-audit.md](database-audit.md).
Exact control DTOs/kinds are in [control-plane-contracts.md](control-plane-contracts.md),
transaction/audit proofs in [transaction-and-audit-contracts.md](transaction-and-audit-contracts.md),
and delivery/claim lifetime in [runtime-and-event-contracts.md](runtime-and-event-contracts.md).

Evidence baseline is `9f135a22ca13c2735366fbdc92b43af99a4a1703`. The integration
refresh to main `6a87572c46534da46e9d2090b8e9dd204679c5bb` has the identical
schema: SHA-256 `4e52efdfa75fec2925f1b74842bbddf4a4ef9b29442878fb0450d0f80af06e42`.
Application browser/tool-catalogue changes on that refresh remain relevant;
schema completeness does not assert the entire application stayed unchanged.

## Read the manifest without duplicating the schema

| Registry | Frozen coverage and meaning |
|---|---|
| models | All 295 existing models: mapped table, ownership class, schema line, reference guard, source anchors and parent equations. Unrelated raw field dumps are omitted. |
| owningForeignKeys | All 730 owning Prisma relations, including original scalar/column keys, exact disposition, planned canonical keys and exceptional kind checks. |
| sqlOnlyForeignKeys | All 9 additional source SQL FKs absent from owning Prisma edges, including inline CREATE TABLE declarations. |
| polymorphicUnions | 50 closed discriminated mappings, source anchors and unknown-kind rejection. These overlap scalar inventory; do not add their count to it. |
| undeclaredReferences | 548 original scalar ID/ref candidates plus 88 newly found structural key/link/subject fields: 636 unique dispositions. External keys are explicitly non-authoritative. |
| jsonReferences | All 208 Json/vector/tsvector fields: exact owning row, planned validator, structural/provenance contract and source definition/consumer anchor. |
| parentConsistencyRules | 197 additional domain equations, enforced with all other reference checks. Every remaining model still has the universal conjunctive contract. |
| sqlSourceFunctions / sqlSourceTriggers | 35 current named source functions and 31 triggers, plus two migration-local pg_temp helpers. Source scan is not live pg_catalog evidence. |
| plannedModels / plannedAdditionalEdges | One new LocalDirectoryAsset and four planned edges, explicitly outside the 295/730 existing-schema counts. Security-only SQL objects have the separate registry below. |

`localFields`, `targetFields` and their column arrays describe the actual schema.
`newLocalKey`, `newTargetKey`, canonical owner fields and guard/validator names
are proposed migration objects. They do not claim missing columns/functions
already exist. Target canonical ownership exists on the private branch of mixed
tables only; global public-news/product descriptors do not acquire fictitious
org/team columns merely because a team row references them.

The four relation classes are exhaustive:

| Class | Exact integrity and access contract |
|---|---|
| same_org_real_team | All original key components plus canonical owning org and real team. Target unique key and same-team composite FK; all other parents also agree. Immutable ownership. |
| stable_identity_reference | Stable issuer/local subject reference only. No profile/member authority copied from UOA. Live exact-team admission/privacy remains required for product use. |
| approved_immutable_descriptor_kind | Private branch requires same tuple. Only the named checked code/verified-public/org-policy kind permits a broker projection/reference; strict shape and trusted immutable provenance, never publish/builtin/system flag alone. |
| bounded_control_reference | The named auth, capability, policy, capacity, transport or retired-edge operation only; purpose/subject/issuer/expiry/fence and closed DTO. No generic include/delegate or inverse content query. |

All ToolGrant rows are T, including config and role grants. The target may be a
verified public ToolRegistryEntry.PLATFORM_DESCRIPTOR; a private tool/instance
must share the team. Org builtin restrictions use PolicyRule.ORG_ACCESS_POLICY,
whose tool scope additionally requires resourceType=tool and that exact immutable
public descriptor. PolicyBinding.ORG_ACCESS_BINDING permits only a live role
enum or stable subject restriction. Org agent/service/team-content bindings are
forbidden. All 16 currently mixed table decisions use the API's exact kind names;
LocalInferencePolicyVersion has only the numeric ORG_POLICY_VERSION control kind.

## Conjunctive parent integrity

Every present reference contributes a constraint. Choosing one convenient
parent, coalescing org/team aliases, or accepting either source or destination is
forbidden. References to different projects can be legal only where the domain
allows them and both projects are in the same team with both resource ACLs; same
team alone does not replace the more specific parent equations.

For each source table the named `security.enforce_<table>_references` deferrable
constraint trigger checks every manifest FK, scalar, array, discriminator,
interpreted structured path and parent equation at commit. Simple ownership
edges use composite FKs and unique target keys. Polymorphic/array/cycle/JSON
checks use the named strict guard and validator; application code repeats
contextual access/source-version checks before use. Default triggers are scoped
invokers. A descriptor/control target that is unavailable to content SELECT has
a separately owned fixed boolean integrity helper with only ID/kind/org/purpose/
revision columns, no private text/secret/content grants. No universal definer.

Unknown interpreted kind/path/target is refused on new writes. Unknown legacy
provenance quarantines the entire row and its consumers. Authored free text and
external URLs remain data, never reference authority; no UUID/name/keyword
guessing is used. JSON referencePaths are the proposed strict validator contract,
not a claim current schemas already enforce those guards. Exact current
definition/consumer anchors are separately labelled currentContractEvidence.

Specific traps covered by the frozen map include:

- TaskSetAttempt owns through item.taskSetId; it has no taskSetId column and
  Run has no taskSetId column. Its run's agent/thread must match the set's
  execution home; all task/source/attempt fences agree.
- OutcomeJobAccessBlock browser resourceId is BrowserPersonalAccessGrant.
  connector_tool additionally binds tool.mcpInstanceId to its resource; executor
  uses its closed operation key. A generic resource UUID cannot change type.
- CommsMessage.sendActionId is MailboxSendAction only on an email stream;
  Meta stream providers require NULL. MailboxSendAction.messageId is external
  RFC identity; GmailDraftAction.messageId is a local chat Message.
- RunToolEffect/RunDocumentSession/RunThinkingChunk/ApprovalRequest toolCallId
  are provider invocation keys. ToolCall.parentToolCallId is the real local FK.
- RefreshToken.sessionId is AuthSession.id with the same subject/family/provider
  and current revocation, not an opaque provider session. Coding host session
  IDs remain external executor/provider namespaces, not AuthSession IDs.
- KnowledgeDocumentEvidence active sources are message, document_version and
  run; document_version requires sourceVersionId=sourceId. outcome is retired
  and unresolved history quarantines. The removed tool_mediator_profiles target
  is never resurrected by interpreting its leftover UUID.
- Cache, search vector, embedding, dashboard material and suggestion output
  require all source IDs/version hashes/provenance. A non-null sink team does
  not validate mixed or unknown sources.

On optional reference deletion, SET NULL clears only the original nullable
reference ID columns, never org/team. Use PostgreSQL's subset SET NULL or a
specific trigger where Prisma cannot represent it. Retain an existence FK for
sealed legacy rows; MATCH SIMPLE on a NULL owner must not create untracked
orphans. New normal writes derive owner from admission and reject caller
mismatch. Ownership/kind/provenance and quarantine state are not user-mutable.
Normalize FK/unique errors so restricted callers cannot probe hidden existence.

## Freeze migration and quarantine lineage

The immutable migration creates constraints/guards; a separate audited offline
ownership operation supplies the reviewed assignments. Existing applied
migrations are not edited. The operation is named
`lineage-v1-conjunctive-fixed-point` in every model entry.

1. Drain old API/worker writers, queues/listeners and delivery before cutover.
   Seal/check the original audit chain under its separate integrity role.
   Record exact source SHA, schema/manifest digest and migration revision.
2. Root ownership requires one proven canonical real-team binding and structural
   origin, including the exact UOA external pair when bound. Serving code never
   uses Team.projectId after cutover. Offline only, the legacy inverse anchor
   may prove an unset Project.teamId when exactly one non-system real Team
   claims that project, its direct org and external binding are independently
   verified (explicit local authority for no-IdP), no canonical/project/source
   proof conflicts, and the complete lineage agrees. Conflicting or multiply
   claimed anchors quarantine; neither candidate wins. This repairs the proven
   provisioning omission without a runtime compatibility fallback.
   Synthetic system-home placement,
   creator subject, current membership/session, name/slug, oldest/first team or
   an org ID alone cannot assign unknown content.
3. Resolve every present structural parent/source under its exact contract.
   Every content proof must agree on one pair and every parent equation. A
   missing, conflicting, retired/unresolved or quarantined source quarantines
   its dependent. Propagate through ordinary FKs, scalar/array/polymorphic refs,
   cached/derived outputs, embedded source refs, exports and object lineage to
   a fixed point. A cyclic component needs an independently proven root and
   all proofs agreeing; a cycle cannot establish its own owner.
4. Known real-team roots receive their exact immutable canonical pair once.
   Retire synthetic Team rows as directory entries and create new empty
   per-real-team homes from code blueprints. Never clone historical documents,
   messages, prompts, tokens, attachments or agent state into another team.
5. Unknown/mixed legacy rows remain sealed with no readable serving policy and
   no byte gateway, even if some existing team field was populated. Keep bytes
   and original audit/hash inputs intact; no guessed assignment, compatibility
   copy, hidden org default or broad rollback role. New normal NULL-owner writes
   are denied. Ordinary serving roles cannot clear quarantine.
6. Preview/output contain only offline-protected row locators/counts, reason
   enums, source-proof hashes and receipt digests. Commit assignments atomically
   after rechecking proof and row/source revisions; a changed source aborts.
   Later exact assignments receive a new signed receipt and re-evaluate all
   descendants. They do not make related ambiguous rows readable automatically.
7. Preserve every canonical v1 AuditLog field/hash. Add owningTeamId as separate
   enforcement only. Start independent exact-team v2 genesis/tips; follow the
   parent's versioned audit protocol, never filtered legacy adjacency or rehash.

Local identity images are the explicitly separate control migration: clear old
User.avatarAttachmentId and Organization.logoAttachmentId. UOA reads live image
URLs and stores no duplicate profile bytes. Only a proved exclusive original
no-IdP directory upload relocates once into LocalDirectoryAsset, with unchanged
local subject/org/purpose and a current revision pointer. Shared/team/ambiguous
file pointers quarantine. No content model targets that control asset as a file.

## Scoped Prisma and native pg interface

Export `withAdmittedTeamScope(opaqueScope, body)`, `getPrismaClient()` scoped
facade, and `withScopedPgTransaction(pool, scope, body)` with a branded pinned
client. Scope is private/immutable and already admitted; org/team strings from
request/job arguments cannot construct it. Keep the shared getter as the single
serving Prisma pool. Classify fixture/offline CLI clients explicitly outside
serving imports. No getRawClient, raw singleton, $extends escape or captured
extension query executing on the original connection.

Each operation uses a short pinned transaction; nested same-scope work reuses
that transaction. A different scope fails. Convert the nine batch PrismaPromise
array transactions listed in the initial audit to callback transactions. READ
COMMITTED only; reject stronger options. Native queries cannot join an existing
Prisma transaction by borrowing a second pool connection: use that callback's
raw Prisma methods or a separately explicit native unit, never claim cross-driver
atomicity. Model/provider/network calls stay outside short transactions, except
the already frozen bounded one-gesture browser lock contract.

After BEGIN on the pinned connection, read actual database name/OID, backend PID
and full pg_current_xact_id(). Sign fresh purpose/audience/org/team/principal/
authority/fence/nonce/lifetime with those facts; install only SET LOCAL. The
verifier compares them to its actual executing context and checks expiry and
current revocation/fence at statement admission. No session GUC, unrestricted
system flag or SQL-accessible signer works. Pool-size-one replay across commit,
rollback, retry, team/backend/database/audience must fail. Details and five-second
statement/ten-second transaction limits follow the parent protocol.

`createPgPool` returns a safe serving adapter: public query(text, values), query
config, callback/result/rowMode/type-parser overloads preserve pg semantics while
using immutable ALS scope and the pinned helper. Inside an existing native unit,
query routes to that unit; outside it, missing admission rejects before content
SQL. Public connect() cannot return unchecked content access. Convert all manual
BEGIN users below to the helper; serving connect() is refused, not an unscoped
escape. Private driver checkout/challenge/key-install primitives are not exported.

| Existing native boundary | Required conversion |
|---|---|
| packages/runtime/src/db.ts:3 | Safe serving adapter with scoped query overloads and no raw connect. |
| packages/memory/src/transaction.ts:7 | Replace pool.connect/BEGIN with branded pinned helper. |
| packages/memory/src/search.ts:456,495 | Both manual search/log transactions use the helper and same native client. |
| packages/retrieval/src/query.ts; api/src/services/thoughts.ts:36 | Existing pool.query uses scoped adapter; positive results must survive RLS. |
| packages/runtime/src/realtime-durable-publish.ts:30 | Root converts ordered insert/NOTIFY to one pinned scoped transaction. |
| packages/runtime/src/realtime.ts:95,234,256,372,494 | Metadata-only private LISTEN; broker TTL discovery then exact-team deletion; subscriber hydration under matching scope. |
| packages/db/src/sweep-lock.ts:116 | Private fixed lock/unlock-only connection, no generic content callback client. |
| api/src/db/reconcile-cli.ts | Legacy global backfills still require an explicit offline migration plan; refresh retirement belongs to genuine API BOOT/tick maintenance. No sanctioned global serving permit is implemented. |
| Remaining memory/knowledge/retrieval pool.query and runtime queues | Scoped adapter, or closed dispatch metadata broker followed by admitted team hydration; no silent zero-result workaround. |

Keep DATABASE_URL exclusively the restricted serving credential. Proposed frozen
deployment names are MIGRATION_DATABASE_URL, AUTH_CONTROL_DATABASE_URL,
POLICY_CONTROL_DATABASE_URL, DISPATCH_CONTROL_DATABASE_URL and
DESCRIPTOR_CONTROL_DATABASE_URL; no fallback to DATABASE_URL for any control
credential. NESSIE_SCOPE_AUDIENCE, NESSIE_SCOPE_SIGNING_KEY_ID and
NESSIE_SCOPE_SIGNING_KEY_FILE configure the trusted signer; key material is
provisioned privately, never logged, persisted in Git, exposed to serving SQL or
passed into tool/executor child environments. The deployment tranche binds these
names to separate credentials and installed verifier keys before new traffic.

## Two fixed numeric enforcement exceptions

Normal ledger/reservation/storage rows remain T. The manifest freezes
security.enforce_organization_budget (evaluateOrgRunAdmission/Continuation) and
security.enforce_organization_storage_budget (evaluateOrgStorageAdmission).
Dedicated nessie_budget_predicate_owner is NOLOGIN/nonowner/nonsuper/NOBYPASSRLS;
serving roles have no membership/SET ROLE and EXECUTE fixed functions only.
Column-specific SELECT and purpose RLS allow only the listed Budget numeric
policy fields, TokenLedgerEvent org/team/time/cost/tokens/billingSource,
BudgetReservation org/team/run/period/estimate, Run ID/org/team/status, and
StorageUsageEvent org/team/deltaBytes. No dynamic SQL/filter/query DTO.

The current verified tx determines org/team; own run/reservation/upload/funding
route must match. Preserve current org-cap locks and atomic own reservation or
storage-delta write. Fixed SQL excludes personal_subscription ledger funding;
subscription runs create no org reservation and retain per-run backstops. Output
is only permit/block/degrade plus fixed reasonCode/approved fallback, never totals,
rows, sibling IDs, activity/history or exact numeric refusal text. Configured caps
can be obtained separately through the typed policy DTO. Team summaries/alerts
contain only their team's values.

## Target registry for new security-only SQL objects

These objects are planned separately from the 295 existing tables and one new
LocalDirectoryAsset. The deployment catalogue guard compares exact named objects,
fields, function signatures, grants/policies and source digests. The security
schema name itself is never an exemption. All private stores deny serving direct
access, have explicit owner/role grants and no PUBLIC execute/schema privileges.

| Planned object | Frozen fields/purpose and privilege |
|---|---|
| security.scope_signing_keys | kid, protected verifier key, validity/retirement/rotation revision; migrator installs, verifier NOLOGIN owner reads exact kid only; no app SQL key read or mint operation. |
| security.scope_deployments | exact deployment audience, database name/OID, key epoch/revision, active status; migrator-only mutation; verifier fixed read. Restore/clone gets new audience/keys. |
| security.worker_boot_receipts | opaque ID, digest-only deployment worker identity, compiled service/purpose, generation, issued/expiry/revoke times; fixed private boot/revoke operations, no product payload. |
| security.job_claim_receipts | opaque claim ID, QueueJob ID, exact org/team, compiled kind, worker-boot receipt, attempt/fence/nonce digest, lease/expiry/settled state; metadata broker creates/renews/settles CAS only; verifier boolean check. No arbitrary target signer. |
| security.control_tick_claims (ControlTickClaim) | compiled mechanical timer kind, bounded time bucket, worker-boot receipt, nonce digest/lease/expiry/state; mechanical claim/settle only, no product payload/resource or team-data assertion. |
| security.migration_receipts | append-only migration version/source/schema/manifest digests, reviewed assignment proof digest, sealed receipt/signature/time; offline ownership operator only. No member list/export. |
| security.quarantine_entries | exact registered table/opaque row locator, closed reason code, source-proof digests, ownership receipt/status; offline operator only. No content/secret body, no serving mutation/clear operation. |
| security.audit_v1_checkpoints | version/org, final canonical chain digest, structural receipt digest, sealed verification state/time and offline-only integrity counts/failure locators; integrity role read/verify, migrator seal; no member output. |
| security.audit_v2_anchors | version/exact org/team and opaque source digest only; exact-Team reads. Historical creation requires the offline checkpoint/assignment receipt; an actually new Team uses the same-transaction fixed AUTH creation receipt. No sibling count/tip/time/failure metadata. |
| security.new_team_audit_receipts | Immutable actual INSERT UUID/org/Team/external pair, signed original control nonce and source digest, original creation-intent fence, backend/xid and DB-clock expiry. Fixed AUTH capture/one-use consumption only; no serving/control-login reads or selectors. |
| security.verify_scope_assertion / security.verified_scope | Fixed canonical assertion verifier/validated tuple reader, actual PID/full XID/database/audience/statement expiry; no signing or caller-selected bypass parameters. |
| security.scope_authority_active and typed revocation/fence predicates | Fixed bounded AuthSession/AgentAccessCredential/VoiceDeviceCredential/session-selection and job-claim lookups using validated principal/reference/fence only. Per-helper exact ID/org/team/generation/revoke/expiry columns; no profile/content delegates. |
| security.enforce_<table>_references / security.validate_<table>_<field> | Exact names enumerated by manifest, fixed row/field guard only. Content invoker or specifically column-limited NOLOGIN integrity owner for control refs. Unknown table/schema/path refused. |
| Fixed cap, directory-asset and control operations | Exact two aggregate functions above, four localDirectoryAssets methods and closed operation matrix in control-plane-contracts.md; grants/signatures pinned to that registry, no generic callback. |

At rollout, compare actual pg_catalog tables/partitions/views/materialized views,
FKs, functions/triggers, roles, policies, ownership, column grants and extension
objects with the approved immutable registry. Any unregistered accessible object
blocks serving startup/promotion. _prisma_migrations remains migrator-only; removed
historical tables cannot be accepted merely because a migration once named them.
Source-only evidence cannot establish actual production superuser/BYPASS/owner
state, pooled connection behavior or absence of manual SQL objects.

## Required verification after approval

Use the actual restricted role, not the migration owner: missing/NULL/forged scope,
owner/BYPASS/SET ROLE/row_security off, same human/admin in A and B, nested selects,
raw SQL, lazy Prisma promises, all writes and cross-parent/cycle/array/JSON refs.
Prove pool-size-one and concurrent A/B scope replay refusal, fresh retry facts,
between-statement committed revocation/claim replacement, callback atomicity and
all native pg overloads. Positive native retrieval/search must still return own
results. Quarantine fixtures cover NULL/shared roots and all derived consumers;
v1 hashes remain byte-identical and v2 chains independent. Test malformed policy/
secret projections, org-cap concurrency/funding exclusion, local-asset wrong
subject/org/purpose/UOA/team-file adoption, queue fencing and per-subscriber
realtime hydration. Test actual deployment role/catalogue guard and upgrade path.

Source coverage check run for this amendment:

```text
python3 docs/plans/2026-09-30-team-isolation/validate-relation-manifest.py
PASS schema sha256 4e52efdfa75fec2925f1b74842bbddf4a4ef9b29442878fb0450d0f80af06e42
PASS exact model/FK closure: 295 models, 730 Prisma FKs, 9 SQL-only FKs
PASS scalar closure: 548 original + 88 structural key/link/subject = 636 refs
PASS derived closure: 208 Json/vector fields; 50 closed unions; source paths/lines valid
PASS all contracts classified; current fields/columns match; planned keys labelled separately
SOURCE-ONLY: no application test, migration, live role/catalogue or RLS proof
```

The validator asserts exact sets, not counts alone. It checks current FK key/column
mappings, scalar/Json closure, closed schema enum unions, contract names, SQL
columns and source path/line validity. This is planning evidence; the runtime,
restricted-role, upgrade and signed-in flow tests above remain required work.
