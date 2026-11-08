# HTTP and RPC gateway adapter

Status: source implementation, not qualified or mounted in the application.
This tranche starts from private `426cafa72642f6addd72712779e3da639bb26084`
and public `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`. It implements the
transport portion of T09/P02/P08–P10/P36; it does not establish live parity.

`registerT3SessionGateway(app, ingress)` is the production registration export
in `api/src/services/t3-session-gateway/index.ts`. It registers the five original
`EnvironmentHttpApi.groups.orchestration` GET paths and `/ws` below
`/t3/environments/:routeKey`. It has no default ingress. The parent composition
must bind the real T08 directory/auth and T07 broker before calling it from
`register-api-routes`; this source does not create alternate authority or advertise
an unavailable environment. Descriptor, OAuth and ticket routes remain T08-owned.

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
Real broker and ingress symbol composition remains blocked pending parent
integration. The gateway rechecks routing before releasing finite responses and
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
`RpcOutputProtocol` and `SocketFrameParts` namespaces export the original
`terminal/OutputProtocol.ts` and `shared/socketFrameParts.ts`; no framing engine
is copied into Nessie. The existing mounted client URL patch is unchanged.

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

## Verification and integration still required

Authored fixtures use real Fastify registrations, Effect RPC client/server,
original codecs and original multipart/window code with synthetic broker input.
They cover opaque Unicode/slash IDs, raw compact history, typed failures,
protocol rejection, source error Exit, multipart results, held ACK, cancellation,
lane loss, stale epoch and receipt identity. They are not a UOA, custody,
retained-history or durable broker acceptance proof.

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
