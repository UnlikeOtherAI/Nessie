# Environment discovery and product admission

Status: authored source, 8 November 2026. Runtime qualification is pending.
This tranche registers the Nessie directory and connect door and supplies the
shared product-access service. It does not issue an environment credential,
admit original retained-human continuity, bind a broker, or dispatch a command.
It does not establish P01/P02/P30/P36 completion.

## Directory and owning surface

`GET /api/t3/environments` returns raw `{ environments: [...] }` from
`ExecutorT3Environment` joined to the canonical executor. Each entry includes
the exact environment ID, executor ID, opaque route key, computer label,
public HTTP/WebSocket endpoints and availability. `GET
/api/t3/environments/:routeKey` reads the same entry. No transcript, profile,
membership mirror, statistics or provider credential enters this projection.

The owning user surface remains the shared Dev/computer Sessions view. Its
client wiring belongs to the session UI tranche. These endpoints are a
machine-only integration seam until that doorway and the corresponding tool
registrations are integrated and exercised.

Current selected-team UOA authority is consumed before and after the read.
The existing executor team predicate and private owner/admin assignment apply
inside the final query. Organisation administration and shared computer use
cannot reveal a private environment. A single-session reader uses the existing
session index and exact-thread admission below, never this full environment
directory. An ambient project claim does not filter discovery.

Offline entries stay present. Availability distinguishes `offline`,
`source_conflict`, `source_unavailable`, `capture_incomplete`, and
`transport_unbound`. Root conflicts are sticky; neither newest-root selection
nor disappearance of another root resolves one. Capture completeness requires
the root's current generation and both completion markers. Even a complete
capture remains `transport_unbound`: it proves neither runtime custody nor a
live session connection. Every entry currently has `connectable: false`.

## One access service for gateway and tools

`admitT3EnvironmentScope(prisma, actor, publicOrigin, input)` takes:

- `routeKey` and `expectedEnvironmentId`, compared without ID rewriting;
- `purpose`: `bootstrap`, `read`, or `command`;
- `scope`: `{ kind: 'environment' }` or `{ kind: 'thread', threadId }`.

Environment access, bootstrap and command access require the private computer's
current pairing owner and admin assignment. A shared reader may request only
an exact-thread read, which joins `ExecutorT3SessionSource` to
`sessionAccessWhere` in the final query. The source's UUID index key never
replaces its original thread ID. Parent, sibling, family, native-association
and referenced-resource access must each be admitted separately by their
consumer; this result does not grant those targets.

Bootstrap and command preparation refresh the original human through the
canonical UOA factory. Call this service before effect locks. It creates a
30-second process-local policy snapshot, with an opaque seal, stable principal
references, selected team, scope, executor authorization revision, decimal
connection epoch, source-generation binding and exact public endpoint. It is
not a bearer capability or a persisted authority. Serializing it loses its seal.

`renewT3EnvironmentAdmission` requires that same unexpired snapshot and original
human credential reference, then repeats current admission. Grant removal,
executor removal/reassignment, team withdrawal, epoch/revision changes, source
generation changes and changed public origin fail closed. A later sign-in
cannot renew the old snapshot. The broker must independently reconsume current
human authority and product grants under its delivery locks, then establish
runtime custody, all operation targets and the canonical command receipt.
This tranche does not hold or terminate streams; stream owners must use current
admission at each bounded renewal/page/delivery and close on denial.

An internal agent needs the existing prepared original-human carrier, derived
through `prepareDerivedActorHumanAuthority`. An `effectiveUserId` alone is
insufficient. Internal/external MCP and WebMCP retain their own tool grants;
calling this service does not create or bypass a tool grant.

## Connection and credential prerequisites

`POST /api/t3/environments/:routeKey/connect` takes only
`{ expectedEnvironmentId }` and calls `connectT3Environment`. After owner and
identity checks it returns the actual unavailable prerequisite as a typed
error. It issues no token, ticket or successful connection response. Repeating
the request has no side effect and needs no command receipt.

`t3EnvironmentEndpoint` uses the API's canonical `resolvePublicOrigin`, never
raw forwarded headers. It preserves the mount's trailing slash and explicit
WebSocket `/ws` path. HTTPS is required outside loopback development.
`requireT3PublicProofTarget` checks exact public token/session/WebSocket URL and
method equality. This is structural binding, **not DPoP signature validation,
key-possession proof or replay prevention**.

Successful bootstrap/access/socket tickets remain blocked on an integrated
durable credential service and the broker's verified readiness contract. The
credential service needs hashed one-use bootstrap/ticket material, atomic
redemption, expiry, revocation and parent/family binding across API replicas.
Its records must bind only stable human/organisation/team references, the
original canonical authority reference, exact executor/environment/thread
scope and grants, executor epoch/revision, public endpoint and validated proof
key thumbprint. Same-subject renewal must re-admit those bindings; shared
readers must never receive a whole-environment credential. Do not repurpose a
general AuthSession, executor daemon session or a process map for this purpose.

No OAuth exchange, original auth-session wire response, DPoP verifier, socket
ticket, per-credential revoke endpoint or active-stream invalidation is claimed
by these routes. Those endpoints must use the original source contracts when
their prerequisites are integrated, rather than a transcription of T3 types.

## Capability handoff

| Canonical operation | Input/result | Transport | Grants and retries |
| --- | --- | --- | --- |
| `listT3Environments` | Current actor/public origin → raw environment list | Finite GET | Current human, selected team, private owner; repeatable read |
| `readT3Environment` | Same plus opaque route key → one directory entry | Finite GET | Same predicate; absent and unauthorized both 404 |
| `connectT3Environment` | Same plus expected environment ID → typed prerequisite failure | Finite POST | Fresh current owner; no credential or effect; safe repeat |
| `admitT3EnvironmentScope` | Original actor plus exact scope/purpose → opaque policy snapshot | Internal finite call | Exact-thread read sharing or owner-only access; no application receipt |
| `renewT3EnvironmentAdmission` | Same original actor/snapshot → freshly checked snapshot | Internal finite call | Never broadens scope or survives changed fences |

WebMCP and internal/external MCP workers own descriptor/registry wiring for the
first three operations. They must preserve the typed unavailable result and
must not expose the opaque snapshot as a credential. Real command/stream tool
registration waits for its canonical broker operation and receipts.

## Authored verification

`test:t3-environment-authority` is registered on executor-manage and API with
concurrency one and test heaps at most 512 MiB. It requires a migrated isolated
`DATABASE_URL`; absent database configuration fails instead of silently skipping.
The fixtures use the production UOA assurance/admission factories and real
Prisma queries, with a synthetic UOA HTTP transport and no persisted people or
membership mirrors. They exercise private-owner discovery, shared-thread
isolation, exact Unicode IDs, epochs beyond JS integer precision, offline and
conflict states, revoke/renewal denial, public URL checks, and Fastify injection
through the registered route modules. They do not use personal source data.

Only Node 24.19.0 syntax checking and `git diff --check` have run in the assigned
Windows worktree. No dependency install, compiler, suite, database, server,
browser, native app or provider ran. The serial qualification window and
integrated credential/broker prerequisites remain outstanding. The manual
journey still owes Dev/computer discovery, offline reconnect, one shared
thread without siblings, current UOA revoke/renewal, wrong descriptor and
proof-key/public-URL rejection through UI, WebMCP and both MCP surfaces.
