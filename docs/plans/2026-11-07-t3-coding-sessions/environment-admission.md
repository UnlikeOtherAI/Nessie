# Environment discovery and credential admission

Status: authored source, 8 November 2026; unqualified. No build, test suite,
database, server, browser or native job has run for this continuation.

## Authority and prerequisites

The directory uses current canonical UOA selected-team admission and the existing
private executor owner/admin predicate. Offline entries stay visible. Exact
original environment IDs and route keys are retained. It exposes discovery
metadata only: no profiles, memberships, transcripts, statistics or provider
credentials. The owning surface is the Dev/computer Sessions view; UI and tool
workers own its doorway and registrations.

Pairing and session shares cannot establish source-owner export consent.
Every retained admission currently fails with T3_ENVIRONMENT_SOURCE_GRANT_UNBOUND
at the explicit source-grant integration boundary. T05 owns
consumeRetainedT3ReadGrant(tx, {grantId, executorId, environmentId,
physicalRootKey, captureGeneration, scope, threadId?}, actor), where scope is
whole_source or exact_thread. Its current finite read lease and selection must
be consumed on issuance, exchange, use, renewal and per-operation delivery.
Its provenance is prospective-import-grant with an unattested historical baseline;
it never attests original historical ownership. Final composition awaits the
parent-integrated consumer, canonical grant lookup and lease expiry contract.
No injected success callback or pairing fallback activates these credentials.

## Registered finite operations

All routes below are registered by registerT3EnvironmentAuthRoutes and the
directory module through the existing API composition. Auth results use the
pinned original codecs from @nessie/t3-session-source/contracts.

| Operation | Exact path | Input and result |
| --- | --- | --- |
| listT3Environments | GET /api/t3/environments | Current human → {environments} including offline rows |
| readT3Environment | GET /api/t3/environments/:routeKey | Current human → same directory descriptor |
| connectT3Environment | POST /api/t3/environments/:routeKey/connect | {expectedEnvironmentId, scope?, access?} → {environmentId, endpoint:{httpBaseUrl,wsBaseUrl}, credential, expiresAt, familyId} once source consent is integrated |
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
actual ISO deadline, possibly earlier. Connection credentials do not assert
that an offline computer or a source-only runtime is ready to execute.
Directory availability remains offline, source_conflict, source_unavailable,
capture_incomplete or transport_unbound; connectable is false and admission is
source_grant_unbound until the source consumer is integrated.

Product denial is 404 for absent/unauthorized, 400 for identity/proof mismatch,
403 for changed authority/scope, 409 for conflicting source and 503 for a missing
producer or unavailable UOA. Invalid/revoked/consumed credentials and replay are
401. Original auth endpoints preserve original typed error codecs: malformed
requests/scope are 400, invalid credentials/proofs 401, unavailable authority or
producer 500. Offline transport is separate from authorization denial; never
clear the account or silently issue execution readiness because transport is down.

## Persistence, proof and retry

Migration 20261108006000_t3_environment_credentials stores only SHA-256 token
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
Per-target operation and UUID detail producers are the next dependent tranche;
their target catalog/native custody prerequisites are not yet integrated.

WebMCP and internal/external MCP call the same canonical finite functions and
retain their explicit coding_sessions_read/coding_sessions_execute grants.
No tool-only credential bypass exists. Tokens remain secret-reference material,
never ordinary assistant text. Tool workers own registration; no such journey
has been qualified in this worktree.

## Qualification

The authored test:t3-environment-authority gates include real-signature crypto
negative cases, PostgreSQL hash-only/one-use/replay/revocation constraints,
current UOA selected-team and exact-thread denial, offline discovery, URL
binding and registered Fastify routes. Synthetic rows in the storage fixture
exercise persistence only; they do not claim a protected source-owner issuer.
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
