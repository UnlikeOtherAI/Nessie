# Database foundation implementation and integration contract

Implementation follows the full approved package at `859329d91`, approvals at
`4e71e1b73`, and the subsequent strict Turbo environment declarations. This is
an integration milestone, not permission to deploy a partial isolation system.
The remaining JSON reference, migration-lineage and full upgrade proofs below are
required before delivery.

## Newly landed CRM and import boundaries

Correction `20260930103300_crm_import_team_isolation` classifies the six models
added by main's CRM work: `HubspotSyncConnection`, `HubspotSyncLink`,
`HubspotSyncRun`, `HubspotSyncItem`, `CommsCustomerImportBatch` and
`CommsCustomerImportRow`. The current schema and serving catalogue contain 302
models; the original 296-model migration and historical audit remain frozen.
The current extension compiler refuses any missing/new unclassified model
before generating its correction. The historical model compiler now also
refuses current extensions before touching schema or registry files.

All six tables have immutable canonical organisation/real-Team ownership,
active-only FORCE RLS and closed catalogue contracts. Existing rows stay sealed
and receive offline quarantine entries; no organisation, portal, name, user or
JSON value assigns them a Team. Native reference constraints include the owner
and active state. Original broad cascades become deferred existence NO ACTION;
only matching active child tuples cascade, preserving sealed descendants.
Fixed metadata predicates validate the final current row, and reverse checks
prevent source-version placement or a live portal run from losing its original
parent. One active sync run remains permitted per original connection.

`crm-model-isolation-coverage.json` closes the eight additional JSON fields and
source-registered references. Provider record IDs, UUID-shaped DeepCRM IDs,
candidate IDs, target stamps and remote cursors never resolve to local Nessie
content. A sync connection's `connectionRef` is instead an actual local
`McpOAuthSecret.ref` and must match the exact active Team secret. The sixteen
new unique-index dispositions supplement the frozen 702-entry historical key
baseline; the actual PostgreSQL comparison includes the entire current public
unique catalogue, including its active-only replacements.

Temporary Clients imports and row receipts admit only their original human
session principal in the original Team. Owner/Admin product management parity
never admits a colleague's staged bytes. A fixed trigger validates the closed
upload/document union and extracts only document `pageId`/`versionId` into
immutable metadata columns. Uploads cannot carry local document/attachment
pointers. Documents pin the exact page→version→attachment, source byte metadata
fingerprint and current CRM authority version. Current private ancestry and
retained disclosure checks run before staging or reading; CRM has no private
conversation audience waiver. Provider row keys retain an opaque `recordId`
but their provider/org/Team tuple must match the original pinned authority.
Changing that authority can proceed normally and makes prior staged content
unreadable. Mechanical maintenance receives no direct private-content access;
expiry erasure requires a separately closed metadata-only operation.

Local inference preparation now captures `preparedEditorSessionId` and
`preparedEditorScopeGeneration` from the verified original human session.
Provided mismatches and later provenance edits are refused. Historical NULL
pairs remain unactivatable, and an activation transition requires the fresh
original SID/generation/principal, preventing a replacement browser session
from adopting consent. Native non-activation lifecycle effects retain their
separately admitted source; no profile/account-link lookup reconstructs editor
authority. API confirmation and shared activation still validate fresh UOA
identity and the actual native host/model/consent revisions.

These are database boundaries behind the existing Clients spreadsheet-import,
Admin HubSpot sync and local-inference consent surfaces; no new UI capability
is introduced. Independent ordered fixtures replay every immutable migration
through core33 with five restricted serving logins. The exact final fixture
passes 80 actual PostgreSQL tests with zero skips through Turbo at concurrency
one, plus package lint/typecheck and focused changed-test lint. This fresh-install proof
is separate from the required seeded historical upgrade and offline v1 audit
proof. Private MCP owner/credential descendants and the original 208 JSON
provenance dispositions remain explicit unfinished work below.

## Original private human descendants

Correction `20260930103200_private_assistant_descendant_lineage` adds restrictive
SELECT/INSERT/UPDATE/DELETE policies to 214 exact Team tables. The published
`private-assistant-lineage.json` names every table and its declared, registered
scalar, array and closed-union structural references. The compiler follows the
entire metadata parent closure, including indirect document chunks, call
participants/invites, browser tabs/logins, nested tasks, executor children and
workflow state. Typed ID deduplication terminates legitimate cycles such as a
page, published version and core-document binding. The provider-opaque
Browserbase project handle remains outside that graph, as proven in core31.

Each private Agent, original human PA, personal browser principal and personal
mailbox owner admits only its original human in the exact active real Team.
The additional mailbox agent grant remains necessary for product agent access;
it never grants another human that owner's mailbox or encrypted credential row.
An organisation admin, owner, agent/system flag or mechanical service principal
has no private-content exception. A normal Team room, agent or shared mailbox
remains available under its existing product entitlements.

The 91 fixed Boolean functions expose only per-model admission results. Their
internal typed traversal is unavailable to runtime and owned by the existing
NOLOGIN/NOSUPERUSER/NOBYPASSRLS metadata guard. Enumerated column grants contain
only IDs, original Team/owner, active-state and structural discriminators; no
body, JSON, cookie, key or vault payload is granted. Reverse private channel
and core-document checks also run behind fixed Boolean metadata functions,
so runtime filtering cannot hide a private binding from its own privacy check.

`public.reject_private_agent_binding()` now verifies the real Team, original
fresh human, PA owner, active product ChannelMember and exact private owner
home. It retains its original owner/ACL and has a separately updated exact
protected catalogue entry. It never queries local OrganisationMember mirrors.
Historical migrations remain unchanged.

Mechanical cleanup of private browser/session/tab/login, call/invite/participant,
push/alert, inference/run/checkpoint, reminder/todo/trigger/delivery, executor,
document, stream and embedding descendants is denied through normal runtime
content queries. Any required cleanup uses a separately sanctioned exact
metadata target/value operation; there is no general service waiver.

The independently created restricted fixture `04eb7039` executed the actual
immutable legacy migrations and corrections through core32. The focused Turbo
proof uses Prisma and native SQL on pool1 for three original human/Team
admissions, owner-positive private graph creation/read, colleague and sibling
read/delete/update denial, foreign-parent writes, private core-document cycles,
personal mailbox credentials plus grants, and a shared-room positive. This is
database proof with trusted local verifier fixtures; it is not live UOA,
historical upgrade or production deployment proof. The remaining 208 JSON
contracts and historical lineage disposition are still required below.

## Scope and transaction interfaces

`createTeamScopeAdmitter(trustedAuthority).admit(originalOpaqueProof)` calls the
authority afresh and produces a frozen, WeakSet-branded `AdmittedTeamScope`.
The authority returns exact `organizationId`, `teamId`, `principalKind`,
`principalId`, `subjectVersion`, `authorityKind`, `authorityRef`,
`authorityFence`, `externalOrganizationId`, `externalTeamId` and `expiresAt`.
`principalId` is the stable product reference; for human sessions it is `User.id`
whose external identity is `User.uoaSub`. An admission lasts at most30seconds.
No request-body tuple, same-human membership of two teams, admin flag or system
flag admits another team.

`withAdmittedTeamScope(opaqueScope, body)` installs that immutable admission.
Nested replacement is refused. `withoutAdmittedTeamScope(body)` starts timer,
dispatcher or fresh-authority work without inheriting a request admission.
Long model/provider work runs outside a database transaction. Afterwards it
must obtain fresh authority for its original tuple; expired scopes fail closed.
Interactive session selection changes invalidate that session's proof. A job
keeps its persisted original source/authorizer/team and obtains fresh admission
for that original work; a UI selection never retargets it.

`refreshAdmittedTeamScope(original)` rechecks the original opaque proof with
its original trusted authority, outside inherited ALS. It returns a new
immutable admission only when every field except expiry is unchanged.
`withRefreshedTeamScope(original, body)` then enters that new scope. Both
refuse renewal inside a pinned transaction; a renewal can never retarget
an existing session, job, principal, source or fence. Expired original
admissions can be refreshed only through that original fresh authority.

`getPrismaClient()` returns the shared restricted facade. Lazy delegates execute
on an actual Prisma6.19.3 interactive callback client. Each standalone operation
gets a short transaction; same-admission nested callback transactions reuse
the pinned client. Array transactions, stronger isolation, `$extends`, private
client properties and escaped transaction queries are refused. Ownership
mismatch is rejected at the facade and again by database guards. Integrity
errors retain their structural error code with sensitive metadata removed.
Before the outer callback commits, both drivers check the active admission
and call `security.require_team_scope()` again. Revocation, expiry or a
replaced assertion rolls back prior writes. Native pinned queries also
check the current immutable ALS admission on every call, including callbacks
captured and executed under a different context.

`createPgPool()` in `@nessie/runtime` uses the scoped factory. Public `query`
supports strings/values, query configs, array row mode and callbacks under the
current admission. Public `connect` and client-submitting query streams are
refused. `withScopedPgTransaction(pool, opaqueScope, body)` exposes only a
branded pinned query client, valid until the bounded callback ends. It supports
same-pool/same-admission nesting. Prisma and native transactions are separate
driver transactions; their nesting is not an atomic cross-driver unit.

After BEGIN the private signer reads actual database name/OID, backendPID and
full `pg_current_xact_id()`. It signs a fixed21-string array for purpose
`nessie.team-data.transaction.v1`, exact audience/tuple/principal/authority/
fence, expiry, nonce and keyID. PostgreSQL validates those actual transaction
facts, HMAC and current bounded authority records. A saved session-level GUC
cannot replay the proof after commit, rollback or checkout to another backend.
The verifier exposes `security.verified_scope()` JSONB orNULL and
`security.require_team_scope()` JSONB or SQLSTATE42501. Keys and
`security.scope_authority_active(jsonb)` are not callable/readable by serving
roles. READ COMMITTED, five-second statements and ten-second transactions are
mandatory.

The verifier returns exact camel-case fields listed above. For `job_claim`
it additionally returns `queueJobId`, `workerBootId`, `claimAttempt`,
`sourceAuthorityKind`, `sourceAuthorityRef`, `sourceAuthorityFence`, derived
from the current verified receipt rather than unsigned caller metadata.

## Schema milestone

The immutable core migrations are `20260930100000` through `20260930101800`.
The approved295 models plus `LocalDirectoryAsset` are mechanically classified
in `tenant-models.ts`; all296 tables have ENABLE+FORCE RLS.242T,16M and sevenQ
tables have nullable canonical owner keys where legacy proof is absent.
The264 content branches have normal serving DML only for the active exact
tuple; version-only organisation metadata has no private content branch.

The source-effect migration separates SELECT/INSERT/UPDATE/DELETE policies.
`job_claim` requires the private fixed helpers
`security.job_authority_active(jsonb)` and `security.job_scope_metadata(jsonb)`;
`sweep_claim` requires `security.sweep_authority_active(jsonb)` and
`security.sweep_scope_metadata(jsonb)`. Absent helpers refuse authority.
The dependent dispatch migration owns their exact receipt/source/boot checks.
Derived metadata cannot override any signed tuple/principal/fence field.
Configured user scopes retain their admitted team capability. Mechanical
service scopes additionally require the compiled per-table/operation predicate
`security.sweep_row_permitted(text,jsonb,text)`, whose foundation definition
returns false. The dispatch tranche replaces it with the reviewed graph.

The private `security.verified_team_frame()` returns the cryptographically
verified21-field frame only to the dispatch NOLOGIN owner. It does not check
source authority and never authorizes content. Its sole effect-guard use must
prove the existing live receipt/worker/fence/OLD target revision and allowed
changed columns before advancing that same receipt after an approved mutation.
It is unavailable to every serving class.

`Team.organizationId` is direct. `Team.projectId` is removed from the serving
schema and database after its sealed inverse-anchor evidence is recorded in
`security.migration_receipts`. There is no inverse serving lookup. Projects
live inside their canonical real team.

The FK compiler records all739 original owning-edge dispositions.455 content
constraints include original keys plus exact canonical org/team and active
state, backed by99 explicit unique target keys. Original existence constraints
become deferred NO ACTION; scoped cascades affect only the same active tuple.
They cannot cascade into sealed descendants or cascade an offline owner/state
assignment into unproven children. The nine membership-projection FKs plus
one SQL-only custodian FK now reference stable User.id instead. The dependent
API refactor still retires their obsolete Prisma relation/include surfaces.
The one planning correction is `AutomaticMembershipRule.domain`: its target
is an O verification policy, so it requires a fixed exact-org domain metadata
guard while the rule remains T; it cannot have a team FK to a nonexistent key.

The reference base installs296 named private validators and deferred reference
triggers. Its1375 unique structural records cover all739 owning edges and636
scalar dispositions, including the50 closed unions. Declared/scalar content
targets must exist in the exact canonical org/team and active state. Stable
subject references use only User.id. Mixed descriptor targets require the
frozen control kind, immutable provenance and exact allowed org/global branch.
Identity image pointers use the typed local asset lane and deprecated
Attachment pointers remain NULL. Unknown union branches refuse writes.

`nessie_reference_guard_owner` is NOLOGIN/NOSUPERUSER/NOBYPASSRLS with only
the generated126 target tables' enumerated ID/owner/kind/reference metadata
columns. It cannot read payload, key or vault columns. Neither its membership
nor its Boolean validators is available to serving classes. Deferred guards
validate every supplied parent conjunctively; the separate parent-context,
JSON provenance and specialised storage/vault/source contracts below are
still required before full delivery. Opaque/external correlations in the base
are non-authoritative and cannot serve as an ownership proof.

Queue idempotency is unique on `(organizationId,teamId,topic,idempotencyKey)`.
Both event journals use `(organizationId,teamId,idempotencyKey)`. The SQL
indexes are partial on a non-null idempotency key and the global indexes are
removed. Native ON CONFLICT must name those exact tuples/predicate. Prisma
declares their composite keys. New realtime rows default to `durable_ws`.

`isolationState` defaults to `sealed` on T/M/Q. Existing rows stay sealed;
normal INSERT guards derive the exact admitted tuple and `active`. Updates
cannot change owner, state, dataKind or control provenance. All16 mixed tables
have immutable `dataKind` and `controlProvenanceDigest`; private branches have
no control provenance. Checked control branches are reached only by fixed
typed brokers implemented in the dependent API tranche. No raw control row
enumeration is granted to runtime or LOGIN-inherited control classes.

`AuthSession` gains nullable selected org/team and `scopeGeneration` BigInt.
`QueueJob` gains canonical owner/dataKind plus `authorizerUserId`,
`sourceAuthorityKind`, `sourceAuthorityRef`, `sourceAuthorityFence`,
`claimReceiptId`, `claimFence`; current attempt/status/lease and the private
receipt must agree. Private `job_claim_receipts` and `worker_boot_receipts`
carry digest-only authority/fence material; control-tick claims are distinct
and never create product-data assertions.

Configured sources `AgentTrigger`, `WorkflowInstallation`, `OutcomeJob`,
`TaskSet`, `AgentTodo` and `AgentReminder` have a derived BigInt
`sourceAuthorityGeneration` starting at1. The fixed reviewed field sets in
`source-generation-contracts.json` advance it for configuration, target,
authorizer or pause changes. Scheduler/progress bookkeeping does not. A serving
caller cannot set the generation. Grant capture/admission compares this
generation and independently rejects terminal/cancelled sources; an explicit
authorized resume recaptures the grant.

The additional11 anchors are `AgentTicketWork`, `GmailDraftAction`,
`DashboardDataSource`, `BoardSource`, `CommsConnection`, `CommsEndpoint`,
`CommsMetaPageConnection`, `ProductIntegrationRun`, `ProductTeamEnablement`,
`ExecutorStandingPolicy` and `MailboxSendAction`. The complete17 source field
sets live in `configured-source-authority.json` and are mechanically checked
against real schema columns. Every anchor has nullable `sourceAuthorityRef`
and `sourceAuthorityFence`; only fixed AUTH capture may set or rotate them,
with every other column unchanged and the mandatory private Boolean
`security.auth_source_capture_permitted(text,jsonb,jsonb)` returning true.
The guard rejects a serving INSERT that supplies an anchor envelope and
rejects direct Prisma/native changes even under an otherwise valid team scope.

`AgentDelegation`, `AgentTriggerDelivery`, `AgentMailboxMessage`,
`RunThreadPendingMessage`, `CommsSubscription` and `CommsContactIdentity`
carry immutable original envelope snapshots. Non-null snapshots require the
private `security.source_snapshot_permitted(text,jsonb)` proof; their owner
tuple and source/fence never follow a mutable parent grant. Missing helpers
refuse writes. The dependent AUTH migration owns both predicates and grants
EXECUTE only to the exact NOLOGIN reference/broker owners that invoke them.

Mixed control INSERT/UPDATE branches require the fixed policy or descriptor
NOLOGIN owner, exact approved table/kind, absent team, immutable provenance
and `security.policy_control_write_permitted(text,text,jsonb,jsonb)` or
`security.descriptor_control_write_permitted(text,text,jsonb,jsonb)`. There
is no owner-wide bypass. The dependent broker migrations supply these closed
operation/shape/authority predicates; missing or false predicates refuse.

The pending-thread sweep accepts an exact `pendingSeq` structural marker.
A sweep assertion without that marker is refused; the selected pair comes only
from that row, then its authorized thread batch is drained as one unit.

Only the exact dispatch NOLOGIN owner may update queue lifecycle metadata
without a team frame. The owner guard first checks immutable owner/state/kind/
provenance, then requires installed
`security.dispatch_queue_transition_permitted(old_row jsonb,new_row jsonb)`
to prove the fixed current operation, worker/nonce/fence and closed changed
columns. Missing or false predicates refuse. INSERT/content/source/payload
changes have no such branch. The dispatch migration supplies this predicate
and its exact metadata grants; LOGIN classes gain no table access.

`RealtimeEvent` gains `deliveryKind`, `replayable`, `expiresAt`. Rowless
transient delivery is converted by the runtime tranche to these scoped rows.
The shared listener forwards only validated metadata before subscriber-scope
hydration.

Memory writes, lifecycle operations and search/recall bookkeeping use the same
branded pinned native client; no memory caller acquires a raw connection or
issues its own BEGIN. Model embedding/extraction runs outside transactions,
with fresh original-proof admission before inference and again before the
short persistence unit. Same-scope nested lexical/search transactions reuse
one client. Precomputed vectors avoid repeat inference; null retains the
hybrid lexical fallback.

The memory audience SQL helpers use only the signed team admission and scoped
product channel/project resource memberships. They never read TeamMember,
OrganizationMember, local directory rows or the retired inverse team/project
link. Organisation/team memory wording remains an exact-team row. Private
resource audience containment requires the destination's complete, non-empty
product membership constellation to be a subset of the source; unknown or
wider recipients refuse. Public product resources follow their admitted-team
visibility. No helper enumerates an org/team membership directory.

`AuditLog` retains every v1 hash input/hash and gains `owningTeamId`,
`chainVersion`, `chainAnchorDigest`. New appends are v2 and require the exact
team anchor; runtime cannot update/delete audit rows. The library serializes
independent org/team/v2 chains. Its verifier reports v2 adjacency separately
from `legacyIndividualHashes` and `unchainedCount`; a selected-team v1 subset
is never adjacency-verified. Bounded v2 checks expose `complete=false`.

`LocalDirectoryAsset` is an identity-control store with its own object keys,
purpose, subject/org, immutable revision and lifecycle. It has no Attachment
edge. `User.localAvatarAssetId` and `Organization.localBrandAssetId` are the
new typed references. Deprecated attachment pointers are captured as sealed
migration locators and cleared, with no content copy. The offline lane must
still relocate only proven original no-IdP directory uploads. UOA identity and
directory labels are not required local fields: email/displayName and org/team
name are nullable so the API authority migration can clear bound mirrors;
explicit no-IdP records retain their local values.

## Provisioning and roles

Run `pnpm --filter @nessie/db install:team-isolation` as a separate migrator
process after core migrations and before serving startup. It privately reads
`MIGRATION_DATABASE_URL`, `DATABASE_URL`, `AUTH_CONTROL_DATABASE_URL`,
`POLICY_CONTROL_DATABASE_URL`, `DISPATCH_CONTROL_DATABASE_URL`,
`DESCRIPTOR_CONTROL_DATABASE_URL`, `NESSIE_SCOPE_SIGNING_KEY_FILE`,
`NESSIE_SCOPE_SIGNING_KEY_ID`, `NESSIE_SCOPE_AUDIENCE`. All URLs must name the
same database. Serving environments receive no migration URL.

The signer file is exactly64lowercasehex characters for32random bytes, plus
an optional final newline. A regular0400/0600 file is accepted; group/world
permissions are refused. The production read-only secret mount is
`/run/secrets/nessie_scope_signing_key` through the frozen file env name.

The fixed migrator-only signatures are:

```sql
security.install_scope_deployment(audience text, key_id text, key_material bytea,
  not_before timestamptz, expires_at timestamptz) RETURNS void
security.provision_serving_login(login_name name, login_password text,
  role_class name) RETURNS void
security.enroll_serving_login(login_name name, role_class name) RETURNS void
```

The installer creates only missing serving LOGINs from supplied dedicated URLs;
it also calls the AUTH migration's fixed migrator-only
`security.install_authentication_mode(boolean)`. The Boolean is derived from
canonical `@nessie/config`: mode `local`, no enabled SSO provider and absent
`UOA_DOMAIN`/`UOA_CONFIG_URL`. `NESSIE_CONFIG_PATH` selects the same canonical
configuration source; callers cannot supply an auth-mode override. The installer
refuses if the required AUTH migration is absent. Explicit local fixture
installation passed with all five restricted connections, without changing
existing passwords.
it never rotates an existing password or elevates an unsafe role. It verifies
every supplied connection independently. LOGINs must be nonowner,
NOSUPERUSER/NOBYPASSRLS/NOCREATEROLE/NOCREATEDB/NOREPLICATION and hold exactly
one approved class. The classes are `nessie_runtime`, `nessie_auth_control`,
`nessie_policy_control`, `nessie_dispatch_control`, `nessie_descriptor_control`.
The latter four grant EXECUTE only. Separate NOLOGIN function owners
`nessie_auth_broker_owner`, `nessie_policy_broker_owner`,
`nessie_dispatch_broker_owner`, `nessie_descriptor_broker_owner` receive narrow
function-specific column grants and RLS; serving LOGINs never join them.

`security.protected_catalogue` enumerates every application/internal table,
sequence and approved function/extension. Table policy/trigger/constraint/
column/ACL/owner fingerprints and function body/ACL fingerprints are checked
at startup. A separate structural fingerprint covers index definitions and
validity, column defaults and column-only privileges, sequence parameters and
partition parents. Its introduction preserves prior policy/ACL fingerprints;
unrelated changes are never silently accepted. New broker migrations register exact function names/signatures
and refresh only their explicitly changed tables with migrator-only
`security.record_table_contracts(schema_name name, object_names text[])`.
Unknown tables/views/functions/extensions or privilege drift refuse startup;
there is no whole-schema exemption. The actual PostgreSQL catalogue exposed
two extra legacy search functions and the standalone news version sequence;
all three have explicit source dispositions and registry entries.

`security.check_closed_catalogue(expected_class text)` applies that same
closed registry to each serving class. Callable functions in an unrelated
application schema also refuse startup. Broker migrations register only
their literal function names/signatures and update only their named changed
table contracts, for example:

```sql
INSERT INTO security.protected_catalogue
  (schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,
  security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='security' AND p.proname IN ('auth_inspect_session');
SELECT security.record_table_contracts('public',ARRAY['auth_sessions']);
```

Changing an existing registered function uses the same exact signature/name
predicate for its UPDATE; it never re-fingerprints every function. New internal
tables need their explicit frozen registry entry, ENABLE+FORCE, nonowner
serving denial and exact NOLOGIN owner policies before their first fingerprint.
A function renamed with `ALTER FUNCTION ... RENAME TO` keeps neither digest:
the definition fingerprint embeds the rendered function name and any ACL
change alters the privilege fingerprint, so renaming the registry row alone
leaves it stale. The renamed helper must be re-attested under its new name in
the same migration, after its final name/ACL/owner mutation; compiler passes
that collect names from `CREATE FUNCTION` text must list renamed helpers
explicitly.

The public fixed control interfaces are `createAuthControlAdmitter(adapter)`
and `getAuthControl()`, `getOrgPolicy()`, `getDescriptors()`,
`getDispatchControl()`. Every literal
method accepts `(brandedAdmission, closedInput)`; handles are frozen and
expose no query, connection or signing operation. The adapter verifies the
original opaque proof outside inherited team ALS. Probe kinds confer no
content authority. `policy_source` is a separate organisation-only control
relay: exact original policy grant, stable principal/version, required owner/
admin role and issuer `nessie.org-policy.relay.v1`; team/external-team are NULL.
Hosted org/UOA subject/epoch are present together, while explicit installed
local policy relays keep all three NULL. Other admissions still require paired
org/team bindings. This kind cannot become a team assertion or capture queue
authority; fixed policy RPCs check the original relay grant/tick separately.
Each fixed call uses its dedicated class connection,
READ COMMITTED, actual transaction facts, a fresh nonce, and the existing
private deployment key. The private executor signs the approved27-string
control frame with fixed class purpose/operation and SQL-jsonb input digest.
Control frames and team-data frames have separate domains; the API tranche
owns their strict SQL verifier, one-use receipts and typed function results.
Dispatch uses only the frozen22 operation names. Deployment service receipts
have issuer `nessie.deployment.service.v1` and no subject/tuple/authority/UOA
claims; worker-boot receipts have issuer `dispatch`, exact worker/boot IDs and
decimal generation, without human or team claims. Credential authority has
the verified exact tuple/subject/credential fence and one of the two compiled
agent/voice issuers. Fresh job/sweep receipts remain distinct from those probes.

## Evidence and remaining foundation coverage

The [foundation proof log](foundation-proof-log.md) retains the actual database,
role, source and private-audience checks through core34, including each
checkpoint's limits. Later original-source migrations remain documented below.

## Original maintenance metadata and personal subscription credentials (core35)

Model subscriptions, provider flow state and credential pointers remain private
to the original person inside the exact real Team. An organisation management
role cannot read them. Every new credential captures a private permanent
reservation for its actual UUID, original Team/person and persisted vault handle.
The exact handle is `model-subscription-<subscription UUID>-<credential UUID>`;
refresh retains that pointer, while reconnect creates a fresh UUID and handle.
A retired UUID cannot be reused, even by its original person or a sibling Team.
The reservation grants no credential value or provider payload access.

Disconnect captures the actual current credential ID, subscription ID and stored
handle before deleting the pointer. A caller cannot forge the capture boolean,
substitute another person's pointer or rewrite a retirement source. Old pointers
and tombstones without this proof receive quarantine entries and remain closed;
prefix matching and historical name reconstruction cannot authorize erasure.
The metadata-only erasure command must also refuse any matching live pointer.

Import staging presence and temporary-card grant IDs are derived at their real
ingress. The card's grant must name its original posting run, agent, thread and
Team; the later wait-run pointer must be that same run. This accommodates the
actual producer's create-then-park sequence without a replacement-run lookup.
Callers cannot turn the captured flags into authority. Maintenance selectors
use these scalar facts rather than reading browser-login or staged content.
Fixed cleanup RPCs are a separate milestone; these columns grant no service
access to private bodies, credential bytes or arbitrary JSON.

Fresh owned fixture `nessie_team_isolation_db_api_0930_821d010a` explicitly
replayed the committed immutable baseline plus core35 in lexical order and
recorded the exact SQL checksums. The complete DB Turbo isolation suite passed
96 assertions with zero skips, including the five closed-catalogue checks.
Prisma generation, focused ESLint, DB Turbo typecheck and the immutable
compiler rerun passed. This does not satisfy the separately seeded historical
upgrade or production deployment gates.

## Fixed original-receipt maintenance (dispatch311)

These commands are machine-only. The owning surface is the worker's existing
fixed sweep dispatcher; API timer and worker startup wiring consume the same
private original sweep frame. Every call requires the already admitted original
receipt, nonce, BOOT proof, lease and target revision. Public consumer closures
accept no target, person, Team, table, credential or replacement body. The private
frame signs the literal operation; a different operation or added input refuses.

The NOLOGIN dispatch broker receives explicit scalar column grants for the
following fixed reductions, without private content SELECT permission:

| Handle | Literal sweep kind | Fixed effect |
| --- | --- | --- |
| `reduceApprovalExpiry` | `api_approval_expiry` | Expire the original approval; fail only its parked supported continuation and task; release an idle waiting agent. |
| `reduceAgentCardExpiry` | `api_agent_card_expiry` | Expire the original card. Its captured temporary grant may revoke the exact grant, cancel its original waiting run and clear that session's capability. |
| `reducePushPresenceExpiry` | `api_push_presence_expiry` | Delete only the original heartbeat older than 90 seconds. |
| `reduceLocalInferenceExpiry` | `api_local_inference_expiry` | Expire the original overdue attempt or erase its retained terminal/acknowledged rows. |
| `reduceWorkflowStepExpiry` | `workflow_step_reap` | Apply the existing literal lease/deadline failure, skip pending siblings and fail that parent run. |
| `reduceCommsReplyExpiry` | `stale_comms_reply` | Resolve the original outbound claim against exact connection/request send-action metadata, without sending anything. |
| `reduceImportStagingExpiry` | `import_staging_expiry` | Null only the expired, unleased staged ciphertext and lease; retain every immutable source pin. |
| `readVaultTombstoneErasure` | `model_subscription_vault_erasure` | Return only the actual captured retired handle after matching its permanent origin and refusing every live matching pointer. |
| `completeVaultTombstoneErasure` | `model_subscription_vault_erasure` | Consume the original read receipt with the closed outcome `deleted` or `deferred`. |

Approval context, continuation payloads, card specs, browser provider metadata,
local inference bytes, message bodies and attachments, workflow inputs/graphs/
outputs, staging ciphertext and credential values cannot be read by control
logins or these functions. Structural write guards permit only the closed
table/column/value reduction under that same backend and transaction receipt;
all other fields must remain identical. Service scopes receive no private
content exemption. Embedding remains closed until its independent original
content source and sink contract is proved.

Lifetime checks use the current database clock after the original Team and
target locks. A lease that expires while waiting cannot authorize a reduction
using the statement's earlier timestamp. Approval cleanup also preserves an
archived board's task snapshot while reducing its original live runtime rows.

Temporary browser expiry sets `releasing`, revokes the exact grant and clears
the connection capability/origin gate. Actual pinned provider `endSession`
must still run through a separately proved original source and sink before
the session may become `released`; this metadata command cannot declare remote
teardown successful or export a free provider tuple. Approval notices and card
messages similarly require their own original content source and sink.

Communication recovery never resends. An actually sent email action must match
both the original connection and request ID before it can mark that exact
inbound claim replied. Failed sends release only that same claim. Dispatching,
unknown, detached and mismatched actions retain their original claims, while
newer explicit resolved/snoozed/closed states retain their send fence. Meta
pending messages fail after two minutes; dispatching messages become unknown.
Terminal sent messages cannot be demoted by an older receipt.

Vault erasure keeps the original read digest privately in its receipt and
rechecks BOOT lifetime, lease, original target revision, permanent UUID/handle
origin and absence of a live pointer after the external await. Reconnect owns
a new credential UUID and handle. Completion accepts no handle or provider
error text; deferred erasure records only the literal `Vault erasure deferred`.
The separate durable pre-publication mint reservation correction is required
to recover a process crash after external bytes are written but before the
new credential pointer is published.

Fresh owned fixture `nessie_team_isolation_db_api_0930_5f308709` replayed every
immutable baseline migration plus dispatch311 in lexical order and recorded
their exact SQL checksums. The complete DB Turbo isolation suite passed 117
assertions with zero skips, including all five closed-catalogue checks. Natural
three-second leases were held behind both the original Team lock and the exact
sweep-target row lock; each expired command refused and preserved its bytes.
DB Turbo typecheck, strict test typecheck, focused ESLint and the immutable
compiler rerun passed. This remains a fresh baseline proof; separately seeded
historical upgrade, provider teardown and production deployment remain required.
The worker dependency build stopped on the existing executor-manage tool-registry
unique key, which still omitted `teamId`; no rebuilt worker is claimed here.

The dispatch311 generator uses its sealed operations and graph snapshots under
`packages/db/scripts/maintenance-baseline`; later selector corrections may
extend the current manifest without changing the published311 SQL bytes.

## Original mint journal and repeatable vault erasure (37/313)

Core37 adds permanent metadata for an original subscription credential mint
before any external vault write. `reserveModelSubscriptionCredentialMint`
accepts only the subscription ID and expected epoch in a genuine original
human Team scope. PostgreSQL allocates the reservation and credential UUIDs,
captures the actual prior UUID/name/reference, original SID and generation,
person, subject version and epoch, and records a five-minute database deadline
plus an immutable pending tombstone. This private ledger is inaccessible to
serving and control logins.

`publishModelSubscriptionCredentialMint` accepts only the reservation ID and
provider expiry, inside the product's short status/health transaction. After
the original Team and subscription locks it rechecks that same human source,
unexpired reservation, original epoch and actual prior pointer. It journals
and retires that prior address, inserts only its reserved immutable pointer,
consumes only its own mint tombstone and increments the epoch. A replacement
SID, selected generation, Team, person or expired/retired reservation refuses.
Credential UUIDs and names remain permanently reserved after pointer removal.

Dispatch313 retains the original sweep/read receipt and the fixed
`{vaultSecretName}` projection. It retires an expired unpublished reservation
under its original subscription lock before projecting that exact stored
address; a live matching UUID or name refuses erasure. Completion accepts only
`deleted` or `deferred`. `{completed:true}` records a successful erasure attempt,
not settlement of an external writer. It increments attempts, stamps
`lastErasedAt` and schedules `nextErasureAt` ten minutes later, retaining
`deletedAt:null`. Deferred cleanup stamps the same cooldown and only the fixed
error literal. A held original mint or refresh write may finish after cleanup;
the next fixed sweep revisits the same retired address. No current/latest
credential lookup, delay or prefix inference can close that journal.

The owning surface remains the existing machine-only model-subscription
coordinator and fixed sweep dispatcher. The human link/relink doorways use
these same original publication transactions. This correction provides no
new UI, control content query or identity mirror. Dispatch313 uses its sealed
operations/graph snapshots and updates only its closed fixed erasure write
contract; the published311 migration and its compiler outputs remain intact.

Fresh owned fixture `nessie_team_isolation_db_api_0930_34c08506` replayed every
committed baseline migration plus the explicit37/313 drafts in lexical order,
with exact recorded checksums. DB Turbo passed126 assertions, zero skips,
including all five catalogue/role checks. The actual restricted allocator and
publication tests cover same-person replacement SID, other person and sibling
Team refusal; natural mint and sweep expiry behind the actual subscription
lock; exact prior-pointer retirement; and repeatable erasure after simulated
held mint and refresh writes. Cooldown changes in those tests use only their
owned offline fixture; a human serving scope is proved unable to mutate that
bookkeeping. These are database/protocol proofs, not live vault/provider proof.
DB Turbo typecheck, strict test compilation, focused ESLint, Prisma generation
and both sealed311/313 compiler reruns passed. Historical seeded upgrade,
original provider teardown and production cutover remain separate release
gates. Producer adoption of the frozen reserve/write/publish contract is
required before this correction can serve link/relink requests.

## Original private model refusal correction (core38)

`20260930114030_subscription_model_restriction_isolation` follows the real
114000 producer. It gives model restrictions canonical Team ownership, FORCE
RLS and an immutable `(subscriptionId, epoch, model)` namespace. The actual
private subscription owner, active parent and published credential origin
must match; a sibling Team and another person in the same Team receive no
rows through SQL or Prisma. Relink cannot reuse the prior credential epoch.

The focused uncached DB Turbo proof covers current owner upsert, peer/sibling
read/delete/insert denial and key/epoch transitions. A full ordered owned
upgrade fixture seeds four pre-correction cases: only the active current
private parent with its permanent published origin activates; a prior epoch,
a sealed parent and an unproved credential parent quarantine. The separate
read-only `packages/db/scripts/prove-subscription-restriction-upgrade.ts`
verifies that seeded cohort; a clean install must not manufacture historical
cases to pass that check. Existing account and Agent Designer doorways remain
the homes for model discovery; this DB correction adds no UI.

Core38 is a scoped source milestone. Current-main connector recovery and
personal todo catalogue closure still require core39; backend production
activation remains held for that closure and historical ownership cutover.

## Original connector rejection and private inventory (core39)

`20260930130030_mcp_credential_recovery_isolation` follows the actual130000
connector-recovery producer. It closes all305 current models, including the
two recovery tables and main's personal todo principal/function changes.
Each credential mint has a permanent private original-source reservation and
each change to encrypted bytes receives a new server-owned UUID epoch. The
refresh fence remains a lease. Removing a secret never frees its opaque ref.
Historical mints, failures, dependencies and recovery cards without proved
original use remain closed; the migration does not guess an owner from a
launch-origin JSON object, a latest run or an organisation membership.

`captureOriginalMcpCredentialUse` accepts only the actual instance/reference
and optional trigger, inside a genuine original human session or original
configured job. Its closed database projection contains `useReceiptId`,
`instanceId`, `credentialRef`, `credentialMintId`, `credentialEpoch` and
`triggerId`. `assertOriginalMcpCredentialUse` requires the original runtime
brand and rechecks that same stored source, canonical selection and epoch.
The SDK wraps the projection in its own opaque receipt. Metadata cannot mint
authority, expose ciphertext or adopt a replacement session or claim.

The zero-input job projection admits only the stored closed `run.execute`
grammar under the same live claimed row. It proves the actual Run, Task,
agent ancestry, binding, thread, channel and project and retains only a digest
of the original executor token. A dedicated private NOLOGIN owner reads that
one admitted payload/token source and exports only fixed IDs/digest internally.
It receives `UPDATE(id)` solely for PostgreSQL's actual `FOR SHARE` requirement;
the ID is immutable and the owner exposes no mutation. Serving/control roles
cannot inherit that owner, read private receipt ledgers or query the projection.
Closed-catalogue checks include its role flags and absence of memberships.

Failure and dependency ingress accepts the captured receipt ID, never caller
source/epoch metadata. PostgreSQL stamps the exact Team, effective human,
mint, epoch and original authority. A personal credential remains owner-private
on a shared instance; an API-key audience requires the actual approved
same-Team placement. The first failure's provenance remains immutable when
another genuine routine rejects the same bytes. That routine still proves
its own source, card, dependency and terminal permit.

`prepare_original_mcp_trigger_pause` freezes only the next health revision
and literal rejection/status for the receipt's exact original configured run.
The fixed consumer persists failure/card/dependency/ticket/alert effects before
`pause_original_mcp_trigger`, its final statement. A private backend/xid permit
admits only that exact active-to-disabled connector rejection, mint/epoch,
source generation and health revision through commit. Copied permits, another
job/trigger/xid, unrelated generation changes and later transactions refuse.
Original BOOT, claim/admission lifetime and source are checked with the current
database clock after locks and again by the deferred terminal commit guard.

Main's personal todo validator now runs after canonical Team stamping and
preserves the actual PA/system-agent doorway keys. Both inventory tables and
their descendants require the original personal principal. Historical unscoped
built-in inventory remains unreadable and has a private quarantine disposition;
it is not assigned to a person or turned into shared Team content. Ordinary
agent inventories retain their existing Team/private-agent entitlement.

The owning surfaces remain Apps and the existing in-conversation reconnect
card; todos remain in their existing agent conversation. These database
contracts are machine-only and add no UI or identity authority. Production
activation still requires the consumer's original-use/terminal orchestration,
historical owned-data disposition and separately proved provider teardown.

The owned `4ea37cc4` fixture replayed the committed `cf3f243bf` migration
baseline and the explicit core39 correction in lexical order, with exact
checksums and five restricted serving/control logins. The DB Turbo isolation
task passed148/148 with zero skips. Its actual PostgreSQL proof includes all305
public tables under FORCE RLS, five closed catalogue checks, private peer and
sibling refusals, immutable first rejection across two genuine routines, and
natural receipt/claim expiry after observed source/Run lock waits. Database
typecheck/lint, explicit strict test compilation and focused test lint passed.
The compiler now refuses any change to the published migration bytes; this
fixture proof does not establish provider execution or historical production
activation.
