# HTTP and RPC gateway adapter

Status: production route composition authored and mounted in application source;
not runtime-qualified. The admitted integration bases are private
`e348c5e800b910a3567d651fea6ddd4e6430a811` and public
`c02b036a9f49058d4bcb4def352288515072d604`. It implements the
transport portion of T09/P02/P08–P10/P36; it does not establish live parity.

`registerT3SessionGateway(app, ingress)` is the production registration export
in `api/src/services/t3-session-gateway/index.ts`. It registers the five original
`EnvironmentHttpApi.groups.orchestration` GET paths and `/ws` below
`/t3/environments/:routeKey`. `register-api-routes` calls it with the real
`createT3SessionGatewayIngress(deps)`. Descriptor, OAuth and ticket routes remain
T08-owned. Route existence does not advertise an available runtime or grant access.

The portable dispatch, Effect RPC handlers and socket framing live in
`@nessie/t3-session-gateway` (`packages/t3-session-gateway`). Its compiler checks
the original descriptor unions independently; API builds consume its declarations.
Fastify routes and credential/broker composition remain in the API. This boundary
changes no wire codec, allowlist, admission rule or subscription lifetime.

## Required production binding

`T3GatewayIngress.http(request, signal)` resolves and admits a raw HTTP request.
`rpc(request, signal)` consumes the exact RPC socket ticket before upgrade.
Both return `T3GatewayBinding`, a live reader/connection handle, never a persisted
credential. It requires:

- `current(signal)`: current selected-team, original source and session admission,
  returning the server-owned `ExecutorT3Routing` fields. The gateway allocates only
  correlation IDs and transport ordinals, never environment/thread/command IDs.
- `invalidated`: an AbortSignal triggered on revocation, deadline expiry,
  reassignment, source replacement or executor-lane loss. Lane loss closes even
  an otherwise healthy public socket so the original client reconnects.
- `http(request, signal)`, `finite(request, signal)` and `stream(request, signal)`:
  original correlated protocol unions. The broker resolves and admits all targets,
  filters every referenced result and preserves its existing receipt transaction.
  The stream is pull-based and must honor abort/iterator return promptly; no
  unbounded push queue or transcript copy is permitted behind this interface.
- `close()`: releases this connection's subscriptions and admission leases. It
  never stops a provider or deletes an outstanding command/receipt.

These are consumer requirements, not a canonical admission producer. No callback,
test fixture, route key or decoded payload can create the authority they require.
`ingress.ts` composes `createT3GatewayCredentialIngress` with the integrated
`createT3GatewayBinding({prisma, humanAuthority, publicOrigin, encryptionKeyRing}, lease, signal)`.
The origin comes from `resolvePublicOrigin`, never raw forwarded headers. The
binding resolves a current signed runtime before HTTP admission or socket upgrade;
failed construction releases the binding and crypto lease. No placeholder
principal, reference or runtime generation is created by the gateway.
The gateway rechecks routing before releasing finite responses and
every stream item; epochs and generations cannot change mid-response.

## Wire behavior

HTTP uses the exact source params/query/header and JSON success/error codecs.
Bodies are raw, with original compact tables, dates, cursor fields and failure
tags. No `{data}` wrapper is introduced. Credentials terminate at ingress and
never enter the executor envelope. Unknown host headers are not reflected.
Responses use `Cache-Control: no-store`. Original HTTP schema failures return
empty 400 responses; application failures keep the descriptor's status. Offline
or unbound dependencies return an original internal failure, never empty history
or `thread_not_found`. Protocol-incompatible sockets return the original 426
body before spending a ticket. Fastify decodes opaque route parameters once.

RPC uses Effect 4.1.2 `RpcServer` and `RpcSerialization.json`, with
`RpcGroup.make(...Object.values(ExecutorT3Descriptors))`. It never serves the full
`WsRpcGroup`. Original payload, success, failure, Chunk/Ack/Interrupt/Exit and
notification/discard behavior stay in Effect. The package's new
`TerminalOutputProtocol` and `SocketFrameParts` namespaces export the original
`terminal/OutputProtocol.ts` and `shared/socketFrameParts.ts`; no framing engine
is copied into Nessie. The existing mounted client URL patch is unchanged.

The original `RpcScopeAuthorization` service uses the socket's canonical
credential/runtime lease before and after handler execution. Per-input, target
and mutation authorization remains in the actual broker; lease freshness alone
grants none of those permissions. Fresh rejection closes the socket with 1013.
Handler types retain each original method's schema relation and name only the
request `Scope` that `RpcServer` owns; dynamic invocation erases only the
relation restored by the original request/reply codecs and correlation checks.

The original eight-chunk window and terminal byte window are retained. The
gateway additionally caps pending input at 1,000 frames / 8 MiB, active requests
at 64, RPC concurrency at 64, and queued output and unacknowledged chunks at
8 MiB, permitting one initial frame up to 32 MiB. Negotiated multipart frames
are 48 KiB and are sent consecutively per complete RPC message. Capacity failure
closes with retryable 1013; invalid/oversized input closes the socket. A slow
consumer cannot accumulate an unbounded frame queue. Effect's raw diagnostic
loggers are disabled for this scoped transport to avoid recording payloads.

## Shared UI and tool dispatch

The UI, WebMCP and internal/external MCP owners should consume the same broker
binding and `prepareT3RpcRequest`, `dispatchT3Finite`, `dispatchT3Stream` or
`dispatchT3Http`. `t3GatewayOperation` and `t3GatewayHttpOperation` expose each
original descriptor with its generated ledger entry: canonical method/endpoint,
input/result/error codec, finite/stream kind, grants, targets and receipt policy.
Ledger `bound: false` remains truthful until production owners are integrated;
enumeration is not a capability advertisement.

Original commands retain their `commandId`. Non-command mutations require a
caller-retained `x-nessie-t3-operation-id` RPC metadata header; the gateway never
substitutes a socket request ID or a fresh UUID. Missing/conflicting identities
fail before dispatch. Reconnect may allocate another transport correlation while
retaining the command. Broker receipt acceptance, engine commit and provider
outcome remain distinct. Cancelling a wait releases demand only; an uncertain
mutation must reconcile through the broker with the same command identity.
Client operation-ID persistence for non-command mutations remains a composition
dependency, not an implicit modification to the original client.

Command initiation now has a committed authority producer at T08 checkpoint
`878e49fbb01ee028f2b54e74b0db695f8e5a445d`, read through Git but not yet
parent-integrated here. `createT3GatewayInitiation(actualPrincipal)` accepts an
issued user credential and derives original web/user provenance. The gateway
must never accept initiation from original payloads, metadata headers or tool
arguments. Commands require initiation; reads may omit it. The original request
digest remains request-only. The admission fingerprint binds initiation,
provenance, credential reference and digest; the broker must include captured
initiation in the first-command HMAC and authenticate offer provenance alongside
the original request.

The admitted `createT3GatewayBinding(deps, lease, signal)` already obtains the
actual principal internally, but currently has no initiation handoff. T07 owns
that gateway-specific factory and has been asked to construct initiation there
or expose its exact typed handoff. No ignored extra argument or unused authority
factory is installed at the API boundary. Final command composition awaits that
parent-integrated consumer; the authority producer alone does not enable it.

`vcs.listRefs` has an input-dependent exception to its generic ledger entry:
decoded `refresh === true` requires mutation admission and a
`durable-command-or-delivery` receipt. Omitted/false `refresh` remains a read;
the existing owner authority and workspace target checks apply to both.
Preparation and direct finite dispatch reject refresh without the caller's
retained operation ID. The static `t3GatewayOperation` descriptor advertises
`receipt: conditional-refresh`, `annotations.readOnlyHint: false` and its exact
structural `inputPolicies` condition; the combined method cannot advertise itself
as read-only merely because refresh is optional.
`t3GatewayRequestPolicy(decodedRequest)` resolves that condition for T07/T15 and
WebMCP/internal/external MCP adapters. Its admission classification is policy
metadata, never a grant: the canonical broker must obtain mutation admission,
claim/reconcile the receipt and fence the workspace before releasing a refresh.
The gateway does not implement those owners' authority or receipt transaction.

The gateway consumes the integrated public shared exports
`executorT3RpcInputPolicy(decodedRequest)` and `executorT3RpcOperationPolicy(method)`;
there is no local refresh-condition implementation. Direct stream dispatch validates the complete original
request and stream method kind before opening broker demand, just as finite
dispatch validates its request. A finite refresh cannot enter via the stream API.

The integrated `createT3GatewayCredentialIngress(deps)` yields a crypto lease with
`invalidated`, `current('read' | 'command')` and `close()`. Current returns the
opaque `T3AuthenticatedCredential`, not executor routing. Followup
`da8a461a9de6e94fed7d785e6ec4598629e90901` moves all environment error mapping
into the canonical `t3AuthFailure`: credential/proof/scope failures retain raw
401/400 bodies; missing source/result/native grants, authority outages and
offline/unbound transport return sanitized original 500s. Both HTTP and
pre-upgrade RPC now call that canonical mapping directly. The local error-code
classification has been removed. The canonical signed-lane routing resolver owns
`runtimeGeneration`; the gateway never derives it from credential metadata.

T08's `captureT3CredentialReference`, `prepareT3OperationAdmission`,
`consumeT3OperationAdmission` and `projectT3OperationResult` are integrated. The
capture function checks the actual issued principal through a WeakSet; a
serialized reference must be refreshed against current human, credential and
source authority. The committed result projector only releases
`orchestration.getThreadTitles`; HTTP/history/snapshot, other RPC and stream
results still throw `T3_ENVIRONMENT_RESULT_AUTHORITY_UNBOUND`. Native effects
still throw `T3_ENVIRONMENT_NATIVE_AUTHORITY_UNBOUND`. These are explicit
remaining producers, not successful empty responses. A credential lease
alone never authorizes dispatch. Neither actor-only persistence nor a generated
runtime identity may fill the gap. Retained-read grants and the protected issuer
must be real and current before these gates can admit a request.
The admitted broker also needs bounded signed-runtime invalidation while a socket
has no active operations; its current binding checks signed routing on demand,
but idle crypto renewal alone does not prove lane liveness. This exact dependency
has been sent to T07. No idle-lane revocation journey is claimed.

## Verification and integration still required

Authored fixtures use real Fastify registrations, Effect RPC client/server,
original codecs and original multipart/window code with synthetic broker input.
They cover opaque Unicode/slash IDs, raw compact history, typed failures,
protocol rejection, source error Exit, multipart results, held ACK, cancellation,
lane loss, stale epoch and receipt identity. They are not a UOA, custody,
retained-history or durable broker acceptance proof.
Additional authored fixtures cover actual credential-error mapping, spent-ticket
rejection before upgrade, missing-grant failures and finite-via-stream rejection.
Production-ingress fixtures call the real constructors and registration, refusing
absent/malformed credentials and a missing configured origin before any service
access. They create no successful synthetic principal or authority. There are
22 authored wire fixtures, including forged top-level/payload initiation rejection;
none has run at this source checkpoint.

Only Node 24.19.0 builtin syntax checks (384 MiB maximum) and `git diff --check`
have run. No dependency install, compiler, test suite, database, server/browser,
provider or native job has run in this worker's source-only lane. The new public
exports invalidate package qualification and require an owned normal build.
The [focused gate](../../testing/focused-gates/t3-sessions.md#gateway-wire)
records the required command and parent-owned registration changes.

Manual acceptance remains open: use an actual compatible T3 client through the
mounted directory/token/ticket entry, then read all retained pages, reconnect
mid-stream, cancel a read, revoke authority, and retry a disposable mutation
after response loss. Verify the same delivered operations through Dev/WebMCP and
internal/external MCP. No native or personal provider/session was mutated here.
