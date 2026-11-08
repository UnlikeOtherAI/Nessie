# Source-resolved detail connection contract

Status: source-only integration. Parent private `0c1df6d79e4af6e66d5b9a99efa85a917cb27b87`
and public `05c68584af6fab489f7f3f8bc9f212333c64ef02` supply the canonical detail
producer, standard HTTP envelope and original `/client` exports. The browser
producer now uses those endpoints. No live connection, original-human continuity,
capture admission or provider execution is established by source inspection.

## One definition, two producers

`@nessie/schemas/t3-session/detail` is a type-only product connection boundary.
It imports the original `RelayEnvironmentConnectResponse` type from
`@nessie/t3-session-source/contracts/relay`; it does not transcribe, flatten or
replace the original connect protocol. No runtime Effect, engine, credential
cache or new user/profile store enters the schema's emitted module. Its own
workspace dependency and lockfile importer entry make that type source explicit.
The subpath is separate from the normal schemas barrel and native view DTO.

T08 implements `ExecutorSessionDetailProducer` using current canonical selected-team,
session, source-root and connection authority. These signatures are not injected
trust callbacks and do not provide an implementation that can advertise readiness.

| Operation | Request | Result | Retry and authority |
| --- | --- | --- | --- |
| `resolveExecutorSessionDetail` | `ExecutorSessionDetailRequest`: computer/index-session UUIDs and optional `sourceHint` | `ExecutorSessionDetailResolution`: native, T3 unavailable, or T3 connectable | Finite read; current canonical session read. Retry resolves again; it never creates a session. |
| `connectExecutorT3SessionDetail` | The same UUID request and optional assertion; no caller-supplied original IDs, root, capture, credential scope or endpoint | `ExecutorT3DetailConnectionResult`: connected original response or unavailable | Finite connection authorization; T08 re-admits and resolves again. Original one-use bootstrap/renewal rules apply. This operation never dispatches coding input or reports provider acceptance. |

The retained detail route is `/dev/:executorId/:sessionId`, with its existing
Admin counterpart. The source query parameter asserts what that route resolves
to; it never selects a source file, native provider or grant. Missing/denied and
source-mismatch responses use canonical API errors, without disclosing an identity
the caller may not read. A native response directs the existing native view read;
it does not add T3 fields to `ExecutorSessionViewResponse`.

T08 owns the concrete authenticated HTTP registration and original-codec decoding.
No speculative URL is called by this source checkpoint. UI, WebMCP and MCP must
reach the same producer/admission, not resolve catalog rows in their own authority
code. Connection credential material is private to the client runtime: tools must
not serialize this browser-internal result into a model-visible response. Existing
scoped resource/connection handles are the tool-facing boundary.

## Identity, scope and mounting

T3 identity retains the UUID route alongside exact original `environmentId` and
`threadId`, admitted opaque `physicalRootKey` and `captureGeneration`. Null remains
unknown in unavailable results. Connectable results require actual nonempty root
and capture references; original ownership/capture producers remain prerequisites.
The producer also returns the environment's existing opaque `routeKey`, the real
admission deadline and one credential scope:

- `environment_owner`: owner-only access to this exact environment.
- `thread_read`: access to this exact original thread and environment. Sharing
  never produces an unrestricted environment token or access to related threads.

The original connection's `environmentId` must equal the resolved original ID.
Its HTTP base is the configured API origin plus
`/t3/environments/<encodeURIComponent(routeKey)>/`; its WebSocket address uses the
same host, corresponding WS/WSS scheme and mounted `/ws`. No credentials, query
parameters or fragments belong in either address. The endpoint's original
`providerKind` is preserved as transport metadata, not used as application-source
classification. Production transport remains HTTPS/WSS under T08's policy.

`checkSessionDetailResolution` rejects route or source-hint mismatch.
`checkT3DetailConnection` runs after original-codec decoding and before spending
bootstrap material. It rejects changed computer/session/environment/thread/root/
capture/route, mismatched or widened credential scope, expired authorization,
credential expiry beyond the returned admission deadline, missing credentials and
unmounted or foreign endpoints. These are presentation binding checks, not proof
that a grant was issued; the backend must enforce every operation and revocation.

`t3DetailScopeKey` includes the existing content generation, exact source identity,
mount, credential scope and admission deadline. It contains no credential. Feed it
into the existing scope-retirement/connection machinery when that machinery is
integrated. Do not introduce another session registry, reducer or reconnect loop.
On scope retirement, detach original streams and erase ephemeral bootstrap material.

The browser detail exposes `T3ThreadPort` only with a corresponding original
state and host handle. It copies public checked identity/scope/mount/deadline,
adds a unique opening suffix to `t3DetailScopeKey`, and exposes that host's actual
signal. No connection envelope or credential enters this port. Exact binding
identity fences render selection; its handlers and `assertCurrent()` reject
retired lifetimes. The page-tool adapter uses this same scope key and signal
through the existing registry; canonical server admission remains mandatory.
Do not persist connection results in TanStack caches, drafts, localStorage, logs,
catalog rows or tool results. Losing a connection does not prove provider stop.

## Integration instructions

The canonical catalog checkpoint is private
`6de5604ee0b7c0f6d3a629b97c75f99da9625be2`:
`listExecutorSessionCatalog(prisma, actor, query)` and
`GET /api/executor-sessions/catalog`. It arrived through the exact authorized parent merge, without sibling
cherry-picks. A catalog row is not connection authority. Native aliases only link
identities; no row/provider-name matching can classify a T3 thread as native.

The parent-integrated WebMCP hooks and shared transport remain intact:

- `ExecutorSessionWatch` keeps `useSessionSiteAgent`, `toolRoot`, its hook call
  and root `ref`. Do not overwrite them when composing the source-aware branch.
- `ExecutorConversation` keeps `data-session-composer` and
  `data-session-action-blocked`. This branch includes those same markers; its
  blocked state also includes unresolved recovery identities and storage writes.
- `session-actions` retains the new restoration behavior while using the shared
  `createExecutorSessionTransport` from the WebMCP checkpoint for submit/status.
  Do not restore the old independent endpoint construction during conflict resolution.
- Keep the tool worker's `scopeKey` retirement behavior and request-card markers.
  T3 connection scope augments that retirement boundary; it does not bypass it.

The `/client` state exports and T08 authority producer are integrated. The
original finite browser host arrived through parent public
`148d56ad15c64b4b3c2e8266b811197558a054c9`; the source-aware detail consumes its
actual `open`, `closed`, history and item-read operations. Browser code never imports `/engine`. Current detail grants are
`thread_read`; execution controls require canonical execute admission plus the
original command/receipt/outbox path. See [session detail](session-detail.md).

## Authored qualification

`admin/test/session-detail-connection.test.ts` joins `test:session-detail` and
covers source assertion, opaque identity, root/capture replacement, read-scope
widening, mounted URLs, expiry and content-scope retirement keys. Fixtures are
synthetic decoded values; they prove no source ownership or authority producer.
The Turbo gate, typecheck, original-codec/browser import qualification and actual
T08/WebMCP/MCP denied/revoked/reconnect journeys remain unrun under SOURCE/TINY.
The bounded Node syntax checks and JSON parsing do not substitute for those gates.
## Integrated HTTP response envelope

The two Nessie detail routes return the standard `{ data: result }` response
consumed by the existing admin `ApiClient`. Their structured errors retain the
existing API error envelope and code. Original T3 auth and transport endpoints
continue to return their original raw codecs. The route fixture checks the
native detail envelope; the combined database/browser qualification remains pending.


## Browser HTTP producer

`createBrowserSessionDetailProducer(apiClient, contentContext)` implements both
finite operations through the existing authenticated, selected-team API client:

- GET `/api/executors/:executorId/coding-sessions/:sessionId/detail?sourceHint=`
  returns the source resolution. The optional hint asserts the backend answer.
- POST the same path plus `/connect`, body `{sourceHint?}`, returns unavailable
  or the connected envelope. This is short-lived one-use bootstrap material,
  not a thread state, execution receipt or reusable account credential.

`detail-wire.ts` validates product metadata and decodes the nested connection
with the exact original `RelayEnvironmentConnectResponse` JSON codec. Codec
errors are sanitized so rejected credential input cannot enter API error details.
`connectResolvedT3Detail` compares both admissions before the host consumes a
credential, including an unavailable response's original identity. Structured
canonical denial codes survive the shared API client unchanged.

Both operations reject absent/retired team content. Route cancellation drops
a late GET result; the existing GET interface has no per-request abort argument.
POST combines the route and team abort signals. Neither operation uses TanStack
query storage, localStorage, browser logs or tool results for bootstrap material.
Automatic API bearer renewal remains owned by the existing ApiClient. A lost
connect response is not retried as an execution action: a later explicit retry
resolves and mints again under current admission; unused one-use material expires.

`session-detail-producer.test.ts` is authored, syntax checked and unrun. It
covers canonical envelopes, original decoding, exact source/route, replaced capture,
retired in-flight reads/connects, structured denial and credential-safe decode
errors. Registration adds only admin dependencies on the existing workspace
source package and Effect 4.1.2, their lock importer records, and this unit test
to the existing focused gate. No dependency installation ran.
