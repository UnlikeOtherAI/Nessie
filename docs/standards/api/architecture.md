# API architecture

This is the API coding standard for new work and for code changed during a
refactor. Read it with the shared [architecture guardrails](../../architecture.md)
and the applicable subsystem standards linked from [AGENTS.md](../../../AGENTS.md).
Existing deviations are work to schedule, not patterns to copy.

The [architecture review and refactoring checklist](../../reviews/2026-10-16-api-architecture-review.md)
records the A01–A11 findings, benefits, current evidence and open acceptance
criteria. This file remains the continuing coding standard. Performance tuning
and the admin UI's internal architecture have separate ownership.

## Ownership and dependency direction

The API is a modular Fastify application. Keep its existing functional service
composition; a new framework, dependency injection container or generic base
controller is not required.

```mermaid
flowchart TD
  Root[Composition root] --> HTTP[HTTP routes and route contexts]
  Root --> MCP[MCP adapters]
  HTTP --> Services[API application services]
  MCP --> Services
  Services --> Domains[Domain packages]
  Services --> Infra[Database and infrastructure packages]
  Domains --> Infra
```

This diagram describes dependency direction, not a requirement to create every
box for every endpoint. A route may call a domain package directly when it
already owns the complete operation. Do not add an API wrapper that only
re-exports it. An API service may use Prisma directly; do not introduce a
repository interface for each model without a concrete boundary it serves.

| Location | Responsibility | Boundary |
| --- | --- | --- |
| `api/src/index.ts`, `register-api-routes.ts` | Construct resources, select adapters and register surfaces | Application wiring; not a home for business rules |
| `api/src/lifecycle.ts` | Per-app draining and API shutdown state | The process entry point owns API exit and signals |
| `api/src/routes/` | Authentication handoff, request parsing, service calls, HTTP mapping, streams | Fastify request/reply types remain here or in transport-specific `lib` modules |
| `api/src/mcp/` | MCP protocol adaptation and dispatch | Use the same domain operations and authority as HTTP |
| `api/src/services/` | API-owned use cases, integrations and read models | No imports from `routes/`, `index.ts` or the route registry, including types |
| `api/src/contracts/` | API-only request/response schemas | Shared contracts belong with their existing package owner |
| `api/src/lib/` | Small, named HTTP/bootstrap mechanisms | Do not use it as a generic domain utility directory |
| `api/src/auth/`, `db/`, `queue/`, `realtime/` | Named infrastructure adapters | Keep domain decisions with their domain owner |
| `packages/` | Concepts used by multiple applications or transports with an established package owner | Never import API or worker application source upwards |
| `worker/` | Background execution | The API's documented local-mode worker startup is composition, not permission to import worker internals into services |

The worker has its own shutdown boundary in `worker/src/index.ts`. Each worker
start retains a Prisma lease for its lifetime, including when embedded in the
API; worker shutdown releases that lease after draining worker resources. The
standalone worker entry point owns OS signal policy. This keeps signal
registration separate from the worker's reusable stop operation.

Follow the existing package's public exports. Do not import another application's
`src` files or reach around a package's export boundary. Avoid value-import
cycles; move a shared contract or decision to its actual lower-level owner.
Type-only imports do not create runtime cycles, but a service importing a route
type still reverses ownership. A filename containing `context` does not make
that dependency acceptable.

`pnpm lint:api-architecture` parses and resolves API TypeScript imports through
the TypeScript compiler API. It rejects new service imports from route modules
or the composition roots, including type-only imports, and checks value-import
cycles separately. The annotated exceptions in
`scripts/api-architecture-baseline.json` must match the source exactly: new
edges or cycles fail, and removing a legacy edge or cycle requires removing its
annotation in the same change. An immutable seed in the checker limits the
baseline to those original exceptions, so changing the source and baseline
together cannot admit new debt. Type-only cycles are allowed unless they cross
the service ownership boundary.

## Naming and module shape

Use one domain vocabulary across modules, exported symbols, contracts and tests.
Use kebab-case filenames and directories, camelCase functions and values,
PascalCase types/classes/schemas, and uppercase names for fixed protocol or
policy constants. Preserve established external identifiers and protocol names.

| Purpose | Form | Meaning |
| --- | --- | --- |
| Register an HTTP family | `register<Domain>Routes(app, deps)` | Install routes; a deliberately single-route installer may use `Route` |
| Build a collaborator | `create<Domain>Service(deps)` or a specific existing factory name | Construct an explicitly owned instance, without starting unrelated work |
| Read one resource | `get<Resource>` / `load<Resource>` | Document missing/access-refused outcomes; retain the domain's existing verb |
| Read a collection | `list<Resources>` | Name actor/team scope and explicit filters in its input |
| Change domain state | `create`, `update`, `delete`, `resolve`, `resume` + domain noun | An operation, with its invariants and effects, not a raw model write |
| Authorize | Existing `require`, `assert`, `can`, `resolve…Access` owner | Make whether it throws, returns a decision or writes an HTTP response clear in its type |
| Runtime validation | `<Domain><Purpose>Schema` | Derive its TypeScript shape from the schema |
| Module dependencies | `<Domain>Deps` / `<Domain>Context` | Name the owning responsibility and expose only what it needs |

These verbs describe real distinctions; do not rename all `get` functions to
`load` or introduce aliases for cosmetic uniformity. New names must not conceal
whether they are a database id, UOA subject, external organisation/team id,
resource owner, requesting person or acting agent.

Split modules by cohesive responsibility, such as access, commands, read model,
provider transport or contract. A growing feature may have a domain directory
under `services/` and a corresponding route family. Do not move the whole API
into a new folder scheme just to make it look regular. Avoid `helpers`, `extras`,
`common`, numeric suffixes and large new barrels. Keep code within the existing
500-line rule and its lint ratchet; moving arbitrary lines out is not a refactor.

## Composition and inheritance

Prefer plain functions for operations and structural types for collaborators.
Create a factory when dependencies, resource ownership or a useful group of
operations justify an instance. Supply clocks, ids, network transports and
publishers at the boundary where a deterministic test or an alternate real
adapter needs them; do not add unused injectable parameters to every function.

Use `Pick` or a domain-owned dependency type to state the capabilities a module
actually consumes. `RouteDeps` is the composition root's assembled resource
object, not the default interface for every new route or service. Reuse a
domain context when the same domain deliberately shares it; do not create a
second generic service locator. A test should be able to satisfy the declared
dependency type without casting an unrelated partial object to `RouteDeps`.
Include capabilities forwarded to a downstream operation as well as direct
reads. Keep provider credential material explicit when that operation needs it;
the accounts route, for example, supplies the encryption ring used to discover
mail folders. Read-only health reporting takes limiter read methods and the
rate-limit configuration, rather than the limiter's mutation lifecycle or the
whole server configuration.

Use interface/type extension to refine a contract, not to inherit runtime
behaviour. Classes are appropriate for an object with a real resource lifecycle
or for typed errors. Extend `Error` for a named failure family; a specialised
provider error may extend that family if callers can handle it through the same
contract. Do not create base services, base controllers, generic CRUD hierarchies
or mixins merely to remove a few similar lines. Shared behaviour should have one
named function or composed collaborator at its real owner.

## Requests, contracts and failures

An ordinary HTTP handler follows this order:

1. Obtain the admitted actor through the existing request helpers.
2. Parse body, params and query through `parseInput` and the owning runtime
   schema. Return when parsing has already sent a refusal.
3. Call the domain operation with explicit scope and validated input.
4. Translate the known domain outcome into HTTP and serialize the response.

Keep provider callbacks, raw signature verification, streaming, redirects and
protocol-specific endpoints explicit. Their different wire shapes are deliberate
contracts, not invitations to force everything into an ordinary JSON response.
Retain signature verification against the original bytes before consuming a
provider event as trusted input.

Use the existing `createApiResponse` data/pagination envelope and `sendApiError`
error envelope for ordinary JSON REST responses. Reuse the existing shared
pagination contract; do not create another API-wide cursor or page wrapper.
New path and query inputs get schemas as well as bodies. The shared guardrail's
tolerance for an existing single UUID params cast is not a template for new
unvalidated endpoints.

Parse caller input with `parseInput`, which consumes validation failures at the
request boundary and returns the standard 400 response. Parse server-produced
DTOs with `parseApiResponse`; it marks a schema violation as a logged 500
contract fault instead of reporting the caller's request as invalid. Do not
pass a response-schema `ZodError` through the request-validation mapping.
The global handler treats an unclassified bare `ZodError` as a logged, safe
500 too. Only `parseInput` or Fastify's request validator establishes that an
error came from caller input. Keep explicit protocol-local validation mappings
for provider callbacks and other signed or non-JSON transports. Server logs
record only Zod issue counts and paths, never raw error objects or rejected
values.

A public runtime schema has one owner. Put a shared wire/domain shape in the
existing domain package or domain file in `@nessie/schemas`; put an API-only
shape in `api/src/contracts/<domain>.ts`. Infer types from schemas. Keep a
database row type, domain type and wire representation separate when their
semantics differ, using an explicit mapper instead of an unsafe cast. Do not
expose Prisma records or hand-copy DTOs into another client. Validate untrusted
stored JSON, provider responses and queue payloads at their owning boundaries.

For a new imperative service, report failures through a typed domain error with
a closed code vocabulary and a safe message. Map those codes to HTTP in the
route family's existing error mapper. Do not put `FastifyReply`, HTTP status
selection or response writing in new domain services. Preserve an existing
domain's result union until migrating that whole boundary and its callers.
Multiple successful business outcomes, such as approval required versus done,
belong in a discriminated result; they are not transport exceptions.

Never classify errors by their message text. Handle only known typed failures
or an external protocol's structured codes. Unknown errors reach the global
handler and remain server faults; do not convert them to a generic success,
empty collection or catch-all 400. The global Prisma/Zod mappings are a backstop,
not a substitute for input validation or explicit domain failure mapping. A
response-schema failure caused by server output must not be presented as a
client's malformed request.

## Identity, scope and mutation authority

HubSpot settings resolve bound-team names through the admitted subject's current
UOA team reader. The shared settings DTO allows an absent current label; the
admin preserves the stable team selection and uses its translated unavailable
label. Genuine local teams retain their local names. Known authority denial
and outage errors remain distinct; unknown failures remain HTTP 500 errors.

Call records retain stable human references only. HTTP call responses may
hydrate nullable names from the admitted caller's exact selected-team roster;
durable `call.incoming` realtime events carry the caller reference with null
profile fields because the replay log persists their payload. A consumer that
needs a current name reads it through its admitted call view.

Read the [team model](../team-model.md) and
[organisation administration](../organization-administration.md)
before changing these boundaries. UOA owns durable human identity, profiles,
membership, invitations and its organisation/team hierarchy. Store stable
references and product-specific extensions only; read UOA-owned information
through its API and its existing bounded caches. Discovering a duplicate durable
identity authority requires an API-backed refactor and data migration, not an
additional copy or local fallback. The non-IdP local install's explicit
behaviour does not grant a second identity path in a bound installation.

An encrypted, scoped, rotating UOA-issued refresh token or opaque session handle
may be retained when required by the relying-party protocol; it remains session
material, never a local credential or profile/membership authority.
Project membership is Nessie-owned: remove UOA-derived projection rows as part
of the authority migration without deleting genuine product project grants.
Bound hidden `systemManaged` product teams may have no external UOA team id
when their `channelRoot` project belongs to a real bound UOA team in the same
organisation. A migration preflight must preserve this exact product shape;
it must still reject missing or malformed bound human-team bindings and a
system-managed owner. A null external id alone does not prove a malformed team.

Human names and avatars in call records and incoming-call events are nullable
read-time projections from the current selected-team roster. The canonical
wire schema is `@nessie/schemas`; API and worker callers provide the current
actor identity to the shared roster reader. Durable voice transcripts use the
product speaker label `You`, not a copied UOA profile value. An absent person
has no current profile projection, and a roster outage remains an authority
read failure rather than a reason to fall back to a stored profile.

Call starts and both named-team and channel-derived meeting links require live
entitlement in the exact selected team. Channel-derived links additionally
require current product `ChannelMember` placement, and the channel's actual
owning team and organisation must match the requested scope. A run or route
cannot carry membership in another team of the same organisation across this
boundary.

The selected team is the data boundary. Inside it, the established resource
predicate decides what the caller may see; a session's ambient project does not
silently filter the result. Preserve the distinction between the selected human
team, system-managed home teams and temporary legacy anchor references in the
team-model migration. Do not infer authority from an id, hostname, resource
owner string or request-supplied project/team id.

Use `requireOrgAdmin` and shared `isAdminActor` / `isAdminRole` for ordinary
organisation management; use actual owner and platform-super-admin checks only
for their separate documented authorities. Resource privacy and explicit grants
still apply to administrators. Authorize the use case at its common domain
boundary so HTTP, MCP and background callers cannot drift. Transport admission
is necessary but does not replace the resource check.

The operation that changes state owns its transaction, invariant checks,
required audit record and durable work admission. Use the transaction client
throughout the atomic operation. Reuse the existing mutation/queue/publication
owner rather than issuing a second raw Prisma write from a route. Follow each
domain's established durable effect and realtime protocol: transaction success
must not lose required recovery work, and a rollback must not publish success.
Do not invent a generic event bus or outbox for a domain that already has one.
External effects that cannot share a database transaction need their existing
idempotency and recovery contract, including the original authorizer.

## Startup and resource ownership

Importing a module must not load configuration, open pools, start timers,
install signal handlers or exit the process. Construct app resources explicitly
from the composition root. The standalone entry point owns environment loading,
listening and signals; the documented local-mode worker and reconciliation
exceptions remain explicit there.

Every acquired resource needs one owner and a shutdown handle. App-owned
collaborators must be independently closeable and testable. A failure partway
through construction must release resources acquired earlier, including failures
before `buildApp` returns. Stop background producers before closing resources
they consume, preserve drain/readiness behaviour and do not double-close shared
pools. The app's resource owner closes handles once in reverse acquisition
order; Fastify runs close hooks LIFO, so the owner hook is registered before
plugins and routes and runs after their hooks. The shared Prisma client uses
retained leases: each app releases its own lease, and the pool closes after the
last app/context borrower releases. Resources that take ownership of a passed
handle close it exactly once. Each worker start also retains its own Prisma
lease, including an embedded worker using the API's client. Worker stop drains
and closes worker resources before releasing that lease; the pool closes only
when the last app or worker lease is released. The standalone worker entry
point owns OS signal policy, while the worker stop operation is reusable by
the API and other callers. Signal handlers must remain installed until the
memoized drain completes so another signal joins the same shutdown. This
keeps a second signal from bypassing the in-flight shutdown. The focused worker
lifecycle gate covers repeated and mixed signals during drain.
No new module-scope mutable authority or uncoordinated periodic job is allowed;
follow [horizontal scaling](../horizontal-scaling/overview.md).
Read environment/configuration at the owning adapter boundary; business
operations should receive resolved values rather than rediscover ambient state.

## Verification and enforcement

Follow [testing](../testing.md) and the affected domain's
[focused gates](../../testing/focused-gates.md). A refactor preserves public
behaviour unless its approved scope includes a contract change.

- Test domain decisions through typed collaborators; use PostgreSQL coverage
  for transactions, tenant isolation, idempotency and concurrency guarantees.
- Exercise each changed transport with Fastify injection or its existing
  protocol harness, including refusal/error mapping. Boot/lifecycle work also
  needs failed-construction cleanup and drain tests.
- Run package tests through Turbo with `DATABASE_URL` exported. Keep browser
  and component-rendering suites out of CI; run relevant headless Playwright
  journeys locally when a UI flow actually changes.
- Extend an existing architecture lint rule or add a focused check when it can
  enforce a meaningful dependency boundary. Any temporary baseline must name
  specific existing edges and shrink; do not disable a rule for a directory.
- Document source checks as source checks. They do not establish runtime
  authorization, rollback, resource cleanup or successful execution.

Before merging, name the operation's owner, callers, scope, schema, failure
contract, effects and verification. Check import direction and update affected
standards. A new human capability also names its owning surface and in-context
doorway under Rule zero. The architecture review records the authorized
A01–A11 implementation and keeps each acceptance criterion open until its
source-specific evidence is complete; code landing or an unrelated green gate
does not close it.
