# Environment discovery and credential admission

Status: authored source, 8 November 2026; unqualified. No build, test suite,
database, server, browser or native job has run for this continuation.

## Authority and prerequisites

The directory uses current canonical UOA selected-team admission and actual
whole-source recipient grants. Pairing ownership does not narrow a recipient
who also has current computer access. Command admission retains its separate
private owner/admin check. Offline granted entries stay visible. Exact
original environment IDs and route keys are retained. It exposes discovery
metadata only: no profiles, memberships, transcripts, statistics or provider
credentials. The owning surface is the Dev/computer Sessions view; UI and tool
workers own its doorway and registrations.

Pairing and session shares cannot establish source-owner export consent.
The source-grant seam imports T05's actual consumeRetainedT3ReadGrant and
resolveRetainedT3ReadGrants implementations. Discovery is followed by locked
consumption of the exact grant, source generation, selection and finite lease.
Full-environment discovery requires a current whole_source grant; pairing alone
returns no environment. Exact-thread admission also uses
retainedImportSessionAccessWhere. Missing grants are denial; missing live lease,
offline or unavailable physical source stays unavailable, never revoked.

The consumer's grant ID, generation, selection key, physical root and capture
are included in the immutable credential sourceBinding. Every revalidation
reconsumes them; the admission deadline is capped by the source/UOA lease.
The producer files and 09000 schema are owned by T05 and must be integrated by
the parent before this dependent checkpoint can compile or run. Its protected
native consent activation is still unqualified. No success callback supplies it.
Prospective consent makes no historical original-owner claim.

## Registered finite operations

All routes below are registered by registerT3EnvironmentAuthRoutes and the
directory module through the existing API composition. Auth results use the
pinned original codecs from @nessie/t3-session-source/contracts.

| Operation | Exact path | Input and result |
| --- | --- | --- |
| listT3Environments | GET /api/t3/environments | Current human → {environments} including offline rows |
| readT3Environment | GET /api/t3/environments/:routeKey | Current human → same directory descriptor |
| connectT3Environment | POST /api/t3/environments/:routeKey/connect | {expectedEnvironmentId, scope?, access?} → {environmentId, endpoint:{httpBaseUrl,wsBaseUrl,providerKind:"manual"}, credential, expiresAt, familyId} after current source consent is consumed |
| renewT3EnvironmentCredential | POST /api/t3/environments/:routeKey/credentials/:familyId/renew | {expectedEnvironmentId}, original human and bound DPoP key → new bootstrap in the same immutable family |
| revokeT3EnvironmentCredential | POST /api/t3/environments/:routeKey/credentials/:familyId/revoke | Original current human → {revoked:true}; idempotent, including offline |
| exchangeT3EnvironmentBootstrap | POST /t3/environments/:routeKey/oauth/token | Original token-exchange JSON or form body → original AuthAccessTokenResult |
| readT3EnvironmentAuthSession | GET /t3/environments/:routeKey/api/auth/session | Bearer/DPoP credential → original AuthSessionState; absent credential gives authenticated:false |
| issueT3EnvironmentSocketTicket | POST /t3/environments/:routeKey/api/auth/websocket-ticket[/:use] | Access credential; use rpc (default) or media → original AuthWebSocketTicketResult |

scope defaults to {kind:'environment'}, or is {kind:'thread',threadId}. access
defaults to read; execute is explicit and still requires independent operation,
runtime and custody admission. A shared reader receives only an exact-thread
credential. The two declared original permissions are orchestration:read and,
for execute, orchestration:operate. No implicit filesystem, terminal, provider,
settings, billing or environment-maintenance permission is issued.

The compatible client uses the returned endpoint and credential in memory.
Bootstrap expires after at most 60 seconds, access after 5 minutes, unused socket
ticket after 30 seconds, and the fixed family after 8 hours. ExpiresAt is the
actual ISO deadline, possibly earlier. Bootstrap issuance is also capped by its current 30-second admission deadline.
Connection credentials do not assert runtime execution readiness. Discovery can
show an offline granted environment; the live source consumer refuses issuance
while it cannot recheck the source.
Directory availability remains offline, source_conflict, source_unavailable,
capture_incomplete or transport_unbound. connectable identifies the bootstrap
action, which rechecks the current grant; it does not mean transport or execution
readiness. admission is rechecked_on_connect.

Product denial is 404 for absent/unauthorized, 400 for identity/proof mismatch,
403 for changed authority/scope, 409 for conflicting source and 503 for a missing
producer or unavailable UOA. Invalid/revoked/consumed credentials and replay are
401. Original auth endpoints preserve original typed error codecs: malformed
requests/scope are 400, invalid credentials/proofs 401, unavailable authority or
producer 500. Offline transport is separate from authorization denial; never
clear the account or silently issue execution readiness because transport is down.

## Persistence, proof and retry

Migration 20261108006000_t3_environment_credentials and additive
20261108006001_t3_socket_ticket_use store only SHA-256 token
hashes, stable UOA references and product-specific binding metadata. Families
bind original human authority reference, selected org/team, executor/environment,
optional exact thread, source-generation fingerprint, epoch, authorization
revision, public endpoint, access and proof thumbprint. No token or DPoP proof is
persisted. Org/team/user/environment deletion cascades credential state.

Family row locks serialize exchange, renewal and revocation across API replicas.
Bootstrap and socket tickets are consumed atomically once. Consumed sockets
remain valid only until their parent access token expires or is revoked.
Renewal revokes all previous child credentials and mints another bootstrap;
lost responses recover by another same-human renewal. It never extends the
family deadline or changes its binding. Reconnect after family expiry or changed
source/epoch requires fresh admission. A consumed bootstrap cannot be retried to
recover its plaintext token. These are credential effects, not engine command
receipts; T07 retains original operation receipt and reconciliation semantics.

jose verifies ES256/P-256 signatures, public JWK, typ, key thumbprint, method,
exact public URL, bounded iat/JTI and access-token hash. Key/JTI hashes are unique
across families and replicas. Proof-bearing families require DPoP throughout.
The first exchange may bind an unbound family; it cannot convert an established
bearer family after an access token was issued. Proof replay entries expire
after the proof acceptance window. Bounded pruning removes expired proof rows
and families expired more than 24 hours ago.

Public URLs come from resolvePublicOrigin and the actual mounted request path.
RPC upgrades use wsTicket and dpop query fields, which are redacted in diagnostics.
The DPoP target is the public HTTP(S) /ws URL, as in the pinned client, with ath
hashing the ticket; it is not the WebSocket scheme URL. Media tickets still need
the resource owner's target admission and do not grant arbitrary media access.

## Gateway, operations and tools

createT3GatewayCredentialIngress(deps) in
api/src/routes/t3-environment-auth-ingress.ts exposes http/rpc(request,signal).
It returns {invalidated,current(purpose),close}; current returns the opaque
T3AuthenticatedCredential carrying original actor and exact admission. T09
composes it with T07's signed operation lane to produce T3GatewayIngress and
T3GatewayBinding; this crypto lease alone is not a gateway binding.

The lease revalidates every 15 seconds and before caller operations, aborts at
its admission/access deadline even if refresh stalls, and closes on failed
revalidation. T07 must consume again under its delivery/effect locks and check
every original target and referenced result. Credential scope is never a
substitute for workspace/project/resource/remote-environment permissions.
prepareT3OperationAdmission(services,{request,credential},signal) now snapshots
the original RPC/HTTP request through its codec, binds its digest, actor,
credential reference, target list, purpose and deadline in a process-local
WeakMap, and checks all requestTargets. services includes prisma, humanAuthority
and canonical publicOrigin. Every broker pull/effect calls
consumeT3OperationAdmission(tx,admission) under its existing transaction, after
the complete batch prelock described below. Existing
thread targets resolve through current source grants and imported-session access.
Remote environments are denied outside the credential's exact environment.
Workspace/project/attachment/terminal/provider/create targets fail with
T3_ENVIRONMENT_TARGET_AUTHORITY_UNBOUND until their actual live resource owner
can resolve them; projectRef/path/provider ID strings do not grant permission.
vcs.listRefs with refresh:true is a command and requires a command ID, despite
the historical ledger's receipt:none entry. Issued permissions currently cover
only orchestration operations.

captureT3CredentialReference(principal) verifies the actual issued principal
through a WeakSet and returns version/familyId/credentialId/kind plus the
canonical captured human reference. Brokers persist only that object in protected
receipt/relay state. It is never accepted as public authentication.
refreshT3CredentialReference reloads family, credential and original human and
reconsumes current authority; consumeT3CredentialReference is its under-lock half.

projectT3OperationResult preserves original typed results. The thread-title policy
releases only requested, re-admitted keys. The read policy now covers all five
original HTTP read bodies, archived shell/family/older-settled/projection/search
RPC results and the four original orchestration stream frame types. Shell and
older-settled responses require whole-source scope. Each release consumes current
source selection, root generation and canonical imported-session access, including
typed thread/environment references in lineage, inherited rows, context, handoffs,
transfers, subagents, provider-thread ownership and stream events. Thread/project
pairs must match the current published source mapping. This is source metadata
consistency, not a project/workspace action grant. Foreign environments remain
denied outside the exact admitted environment.

Cursor-bearing pages are atomic: any unauthorized reference rejects the page.
No post-pagination row removal invents counts, order, positions or cursors.
Exact-thread shares therefore refuse a snapshot containing ungranted lineage or
inherited content. Original codec round-trips preserve date/ID-table/compact
representations and remove extra properties; arbitrary source HTTP headers are
discarded. Stored paths, attachment descriptors, provider IDs and opaque tool
output remain admitted transcript content, never resource or native credentials.
Byte access and command targets require their separate canonical owners.

These are policies on the existing signed broker's original source responses,
not a new source reader or callback assertion. Passive captures still cannot
produce live streams; the real runtime/iterator must be bound before delivery.
Turn-item and worktree methods remain blocked by their unresolved nonthread
request targets despite having typed result policies. Unclassified original
errors and unknown future event/context owners remain refused with
T3_ENVIRONMENT_RESULT_AUTHORITY_UNBOUND. No generic field-name walker claims to
authorize hidden identities inside arbitrary tool output.
consumeT3NativeEffectAdmission reconsumes the operation then denies with
T3_ENVIRONMENT_NATIVE_AUTHORITY_UNBOUND. ExecutorT3NativeAlias is not a custody
grant; provider-session/runtime-generation DTOs cannot manufacture one.

WebMCP and internal/external MCP call the same canonical finite functions and
retain their explicit coding_sessions_read/coding_sessions_execute grants.
No tool-only credential bypass exists. Tokens remain secret-reference material,
never ordinary assistant text. Tool workers own registration; no such journey
has been qualified in this worktree.

### Actor tool ingress and operation lease ledger

`authorization/operation-admission.ts` exports
`prepareT3ActorOperationAdmission(services,{actor,request},signal)` and
`refreshT3ActorOperationAdmission(services,{reference,request},signal)`.
The first accepts the actual `AuthorizedActionContext` from the tool ingress.
It preserves the initiating user/agent before deriving its current human source
authority. It does not create a browser credential or a synthetic principal.
Internal grants use `consumeCodingSessionActorGrant` from
`coding-session-actor-grants.ts`: persisted read/execute and exact finite
method/command policy, current active builtin registry entries, and the current
agent. External MCP uses the existing persisted credential's expiry, revocation,
scope, selected-team delegation and exact UOA proof reference. Neither branch
uses caller-supplied scope arrays as authority. An internal grant's null expiry
means no intrinsic policy expiry; source/UOA admission still bounds the operation
and every dispatch/pull reconsumes the policy.

The browser finite-read route uses separate trusted exports
`prepareT3UiOperationAdmission(services,{actor,request},signal)` and
`admitT3UiOperationTarget(services,actor,input,signal)`. Both reject non-user,
agent credential/agent ID, machine, task/tool and other-human delegation fields.
They permit only the five implemented finite reads and freshly prepare canonical
human authority. The actual user/source grants are the authority for these reads;
no agent ID, credential or tool-policy grant is invented. Generic MCP admission
continues to refuse a human without its actual internal/external agent grant.
Only the server's UI route selects this producer, never a body `entrypoint`.
The broker's internal `{kind:'ui',actor}` discriminant is not a wire credential.
Protected references retain `initiation.entrypoint:'gateway'` for this branch;
MCP retains `mcp`. Refresh, unlocked status, batch prelocks and source/result
consumption all preserve that branch. UI reads carry no command provenance and
cannot launch native execution, mutations or streams.
Protected scope/operation comparisons use exact fields, not JSON object key
order, so PostgreSQL JSONB round-trips preserve the captured authority.

`admitT3ActorOperationTarget(services,actor,input,signal)` takes exact
executor/environment, **all** `targets`, purpose and `operation:{method,command?}`.
It returns a sealed routing admission with epoch and deadline, without asserting
runtime generation. The broker resolves the signed live lane. Full preparation
derives operation metadata again from the decoded original request, including
conditional refresh, and compares it with the protected reference. Each distinct
thread receives its own exact scope. Several threads never imply whole-source
access, and the first routing thread never substitutes for all-target admission.
Empty/global inputs require an actual whole-source grant.

`captureT3OperationReference(admission)` validates the process-local seal and
fingerprint before returning protected relay metadata. Actor references retain
stable actor/agent/credential IDs, original UI/MCP initiation, exact method/command, selected
team, all source fences and the original deadline. They contain no profile or
membership copy. Refresh cannot extend that reference deadline or replace its
source scope. The broker stores `{version:1,credential:reference,initiation}` and
binds initiation into its existing first-command fingerprint. `requestDigest`
continues to cover the original request only.

`consumeT3OperationReadGrantLedger(tx,admission)` reconsumes the opaque admission
and returns current human actor, original request digest/correlation, runtime
generation/source revision, ISO `expiresAt`, and ordered `scopes`. Each scope
contains exact executor/environment/epoch, environment or thread scope, and
`sourceGrant:{grantId,generation,selectionKey,physicalRootKey,captureGeneration,
expiresAt}`. **The source grant expiry is a Date.** These fields come from the
actual locked read consumer, never parsing `sourceBinding`. The retained owner
issues one operation-bound catalog lease per scope; it must not merge grants or
reuse tray consent. Replay retains the original descriptor/token and deadline.

`readT3OperationReferenceStatus(tx,reference:unknown)` accepts protected database
JSON, validates its structure internally, and returns `{current,expiresAt}`.
It takes no locks and produces no receipt. Credential status checks family,
child and consumed socket parent; actor status uses the same persisted grant
predicate. It can invalidate a source-held lease without acquiring locks in
reverse order. A positive snapshot cannot authorize a read, refresh a lease,
or replace current UOA/source/native checks and final operation consumption.
Database failures propagate rather than becoming revocation.

`supportsT3ActorFiniteOperation` advertises implemented policy support only for
getArchivedShellSnapshot, getThreadFamily, getThreadTitles, getThreadProjection
and searchThread (all original orchestration methods). Actual grant, source and
catalog-lease readiness remains a per-use check. Broker/tool owners register
these finite operations through the same lane; this module registers no tools.

### Transaction lock boundary

Every broker enqueue, delivery, result projection and effect transaction calls
`lockT3OperationAdmissions(tx,readonly opaqueAdmissions[])` **before** its
executor/daemon/source locks. The maximum batch is 64. The helper validates
actual admission seals and deadlines, then takes sorted UOA proof rows, internal
agent policy/agent/registry rows, external credential/team rows and T3 credential
family rows. It invokes the canonical tool grant consumer before returning.
No source grant is read by the helper. Final consumption repeats the current
predicates while reacquiring only already-held authority locks.

A transaction must prelock its complete batch once. Later helper calls may use
the same admissions or a subset; expanding the batch fails. A transaction-local
marker refuses operation consumption without that prelock. Signed exchange and
effect routes keep the existing authenticated preflight, prepare admissions
outside locks, then prelock before invoking the same signed in-transaction daemon
authorization core. There is no alternate verifier or callback trust.
Standalone exchange, authentication, renewal and revocation also take UOA proof
rows before family locks. This order still requires the combined PostgreSQL
concurrency/revocation qualification; source inspection is not a deadlock test.

## Qualification

### Initiating actor and first-command provenance

`authorization/operation-initiation.ts` exports `createT3GatewayInitiation(principal)`
for the authenticated original web-client entry point and
`createT3McpInitiation(db, actualAuthorizedActor, principal)` for the tool entry
point. The latter consumes current canonical human authority while retaining the
original user/agent actor kind. Neither accepts a requested creation source.
The process-local `T3OperationInitiation` is sealed in a WeakMap.

`captureT3InitiationReference` produces protected broker metadata containing only
version, entrypoint, actor kind/ID and the captured credential reference.
`restoreT3OperationInitiation(reference, verifiedPrincipal)` checks the exact
credential family, ID, kind and original human. It is for protected relay state,
never a public origin assertion. Renewal invalidates the old credential reference.
No profile or membership data is copied.

`prepareT3OperationAdmission` accepts optional `initiation` (sealed or captured);
commands require it. Its `initiation` and `provenance` properties are nullable for
reads. Provenance is the exact original `Threads.ThreadManagementProvenance`.
The admission fingerprint binds provenance, initiation, credential reference and
request digest. **requestDigest remains the original request digest**; the broker
must include captured initiation in its first-command idempotency fingerprint
and authenticate the provenance alongside the request on its existing lane.
Caller payload `creationSource` never supplies this provenance. Broker/gateway/MCP
composition belongs to their owners and remains pending parent integration.

The operation purpose now reuses `executorT3RpcInputPolicy`, including the shared
`vcs.listRefs(refresh:true)` mutation rule. Nonthread target actions still await
a signed source-graph inspection producer; T07 confirmed none exists in the lane.
No project catalog row or provider alias substitutes for that producer.

The authored test:t3-environment-authority gates include real-signature crypto
negative cases, PostgreSQL hash-only/one-use/replay/revocation constraints,
current UOA selected-team and exact-thread denial, offline discovery, URL
binding and registered Fastify routes. Synthetic rows in the storage fixture
exercise persistence only; they do not claim a protected source-owner issuer.
Operation fixtures cover refresh mutation and rejection of forged in-process
brands. Six additional authored read fixtures cover cursor preservation,
inherited references, wrong transcript owner, exact-thread isolation, foreign
environments, streamed search and unknown context refusal. They have not run.
Positive production exchange, stream invalidation and renewal tests await the
integrated source-owner producer and protected consent path.

Combined parent qualification: export an isolated migrated DATABASE_URL,
TZ=UTC and TURBO_CONCURRENCY=1, then run pnpm exec turbo run
test:t3-environment-authority --filter=@nessie/executor-manage --filter=@nessie/api
--concurrency=1. Compiler heaps stay <=5120 MiB, tests <=512 MiB. SOURCE/TINY
authorization permits only builtin syntax/static checks here; no lane is requested
for a separate install. Manual UI/WebMCP/internal/external MCP journeys still owe
connect/exchange, exact-thread isolation, offline recovery, public URL/key mismatch,
expiry, one-use races, renewal and live revocation on the combined revision.

## UUID detail connection

The actual producer in environments/detail.ts imports the c6e094a dedicated
@nessie/schemas/t3-session/detail contract. Parent integration must supply that
schema export; it is not copied into this branch. Registered routes are GET
/api/executors/:executorId/coding-sessions/:sessionId/detail (optional sourceHint
query) and POST the same path with /connect (optional sourceHint body).

resolveExecutorSessionDetail resolves T3 mapping before the provider metadata,
checks current selected-team/source/session authority and retains exact original
IDs/root/capture. sourceHint is only an assertion; mismatch is 404. Native rows
without a T3 mapping retain the existing native catalog classification.
connectExecutorT3SessionDetail resolves again and verifies the UUID/root/capture
inside credential issuance, then decodes the original RelayEnvironmentConnectResponse
with providerKind:manual. It always issues an exact-thread read credential,
including for an owner opening one shared detail. It cannot widen to environment
access or execution. The response carries actual expiry and memory-only bootstrap;
current auth gates still refuse absent/expired source consent. UI and tool owners
must call these same routes/producer methods and own their visible doorway.

Source verification of the followup uses Node 24 builtin syntax checks only.
No TypeScript compiler, Prisma validation/generation, migration or fixture has
run. Besides T05 ownership modules, parent composition must supply the
c6e094a detail schema export. Shared registration hunks are limited to the
executor-manage package dependencies/test command, their lockfile importer,
Prisma/backrelations/migrations and existing API auth route registration.

## Committed retained-owner contract check

The source imports were checked against T05 private
d59ac0424cef270fe677079007575f30571ffffc and public
0572735d6b0d169e29cdd1fb9e6b93fa108f36ee through Git objects. No sibling
checkout was read or changed. Both are now present through the authorized parent
merge e348c5e8/public c02b036a. No competing sibling followup was cherry-picked.
The wrapper also checks the current
physical root, environment and capture generation after locked consumption;
a whole-source grant for an older capture cannot admit a replacement.
Discovery and consumer errors use the same typed denial/unavailability mapping.
The source consent and manual journeys remain unqualified.
