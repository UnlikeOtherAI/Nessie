# API architecture review — 2026-10-16

Scope: API service/domain composition, auth and process context, persistence,
queue and realtime boundaries, API-to-package/worker imports, naming, factories,
and inheritance at `95fa0a3860ed4042a13acb3bb8db8541eb920fee`. This is a
read-only architecture review. It does not infer a defect from file counts and
does not propose a broad directory move.

The prior review in
[2026-09-05-api-architecture-review.md](2026-09-05-api-architecture-review.md)
was used as a lead list; the findings below were rechecked against this
revision. A TypeScript relative-import graph was inspected, then the cycle
edges and their call sites were checked in source. Type-only edges are called
out separately: they disappear from emitted JavaScript and are not runtime
cycles.

## Findings

### 1. Contact identity reads and mutations form a four-module runtime cycle

**Priority: medium.** `contacts/read.ts:16,191` imports and calls
`identityAssignmentViews` from `assignment.ts`. The latter also owns the
assignment mutation and at `assignment.ts:18,293` calls
`pruneEvidenceForMovedIdentity` from `suggestion-rekey.ts`. That module imports
`suggestionEvidence` from `suggestion-rows.ts:9,30`, while
`suggestion-rows.ts:15,105` imports and calls `loadContactSummaries` from
`read.ts`. These are value imports, so the cycle is:

```text
read → assignment → suggestion-rekey → suggestion-rows → read
```

Current entry points include `contacts/detail.ts:8-9` (read plus suggestion
presentation), `contacts/list.ts:18-19`, and `contacts/agent-operations.ts:18`
(assignment operations). The functions are called after module initialization;
this review did not find a present uninitialized-binding failure. The cost is
that a contact summary read pulls in the mutation module, mutation evidence
maintenance pulls in a presentation module, and changes to these concerns have
to preserve a cycle whose direction is not visible from the domain names.

Recommended remedy: move the read-only `identityAssignmentViews` projection
out of the assignment mutation module, and put evidence parsing in a small
suggestion-evidence leaf used by both row presentation and re-keying. Keep
contact summary assembly and assignment writes in their existing domains. This
restores a one-way dependency graph without adding a repository/base abstraction
or relocating the contact feature. Benefit: each module’s dependencies follow
its operation, and module initialization order no longer constrains these
services.

- [ ] Separate assignment view reads from assignment mutations.
- [ ] Give suggestion evidence parsing a leaf owner and remove the runtime
      cycle.
- [ ] Add or use a focused import-graph check and run the existing contact
      service/route gates for read, assignment, suggestion merge, and re-key
      behavior.

### 2. Voice context, tool execution, and session lifecycle form a runtime cycle

**Priority: medium.** `voice-context.ts:16` imports the voice tool catalog and
at `voice-context.ts:90,121` calls it while building system instructions; it
also re-exports tool declarations/names at `voice-context.ts:179`.
`voice-tools.ts:16,210` imports and calls session billing/error behavior from
`voice-session.ts`. `voice-session.ts:7,193` imports and calls
`resolveVoiceLimits` from `voice-context.ts:49`. Those value edges form:

```text
voice-context → voice-tools → voice-session → voice-context
```

The imported values are used inside exported functions, not during module
initialization, so no current runtime failure was established. The cycle does
couple prompt composition, tool execution, and session admission; adding a
module-level registry or initializer to any one of them could turn the current
lazy cycle into an initialization-order bug.

Recommended remedy: place voice limit resolution in a small configuration leaf
that `voice-session` can consume without importing prompt composition, and keep
tool declarations/catalog ownership independent from the context builder’s
public exports. Retain the current call/session contracts. Benefit: session
admission no longer depends on prompt assembly, and future tool setup can be
initialized without traversing the lifecycle module.

- [ ] Move voice limit resolution behind a leaf owned by voice configuration.
- [ ] Remove the `voice-context`/`voice-tools`/`voice-session` runtime cycle
      while preserving the current declarations and catalog behavior.
- [ ] Verify `api#test:voice-authority` and the focused voice tool-catalog and
      session tests, plus a static cycle check.

### 3. The pure agent-todo service re-export adds an API-local path to a package-owned service

**Priority: low.** `api/src/services/agent-todos.ts:1-19` only re-exports
symbols from `@nessie/team-admin`; the routes module is its caller at
`api/src/routes/agent-todos.ts:49`. The same route already imports
`startAgentTodoRun` directly from `@nessie/team-admin` at line 4. The package
is the canonical owner because both API routes and worker tools use these
operations; the API-local file has no adapter logic or API-only operation.

Recommended remedy: have `routes/agent-todos.ts` import its shared operations
directly from `@nessie/team-admin`, then remove the pure shim. This is a
single-caller cleanup, not a blanket rule to delete API façades: for example,
`services/approvals.ts` combines API-only reads/resolution with a package-owned
creator re-export and is therefore not a pure shim. Benefit: the import path
names the actual owner and avoids renewing the service-path indirection called
out in the earlier review.

- [ ] Replace the route’s service-shim import with the package import.
- [ ] Remove the shim and run the focused agent-todo route/service tests.

## Boundaries confirmed sound

- **API and worker ownership:** `api/src/index.ts:454-455` dynamically starts
  the worker at the composition root when local embedded mode is selected.
  The worker/package source survey found no production import of API source;
  references from packages/worker to `api/src` in this revision are comments
  or test fixtures. Shared operations already owned by `@nessie/team-admin`
  are used from both sides (for example, agent todos and team administration).
  This is a deliberate API-to-worker composition edge, not a bidirectional
  domain dependency.
- **Persistence and queue:** `api/src/lib/server-context.ts:79` constructs the
  context with `getPrismaClient` from `@nessie/db`; CLI entry points use that
  same package client. `api/src/queue/pgqueue.ts:6,13-23` is a narrow typed
  adapter over the canonical `enqueueQueueJob` in `@nessie/db`, preserving
  topic and idempotency-key intent at the API boundary.
- **Realtime:** `api/src/realtime/hub.ts:9-13,43-69` builds the transport and
  connection lifecycle through `@nessie/runtime` primitives and local
  entitlement/delivery collaborators. The explicit `createRealtimeHub` input
  makes the database, pool sizing, authorization checks, and logger visible at
  the composition point.
- **Auth and process context:** `api/src/auth/session.ts` contains pure token
  issue/verify functions. `createServerContext` builds auth admission,
  revocation, sessions, rate limiting, and request helpers from explicit
  config/Prisma inputs; `api/src/index.ts:65-84` composes that context into the
  app. The `@nessie/db` Prisma singleton is process infrastructure, while
  service behavior continues to receive the client or a focused dependency
  object.
- **Factories and inheritance:** factories such as `createServerContext`,
  `buildApp`, `createRealtimeHub`, `createThoughtService`, and
  `createContactServiceDeps` expose concrete seams with injected collaborators.
  The inheritance survey found domain errors extending `Error` and the narrow
  `HubSpotHttpError extends CustomerProviderError`; it found no service/base
  class hierarchy or inheritance-driven problem. No base class or repository
  abstraction is warranted by the inspected code.
- **Type-only back-edges:** the mechanical survey also found apparent
  connections between `customer-provider-resolution.ts` and
  `deepcrm-human-call.ts`, `server-context.ts` and
  `server-origin-policy.ts`, `agent-memories.ts` and
  `agent-local-memories.ts`, and `uoa-billing-client.ts` and
  `uoa-billing-actor.ts`. In each pair, the back-edge is `import type`; it does
  not make a runtime cycle. In particular, the policy module’s `AppConfig`
  import is type-only, and `UoaBillingSubject` is a consumed input type for the
  actor signer. These were not reported as runtime defects.

## Additional composition and configuration pass

### 4. Contact service modules translate domain errors directly into HTTP responses

**Priority: medium.** `api/src/services/comms/contacts/errors.ts:1,35-37`
imports `FastifyReply` and `sendApiError`; `sendContactActionError` both
recognizes a service error and writes the HTTP response. The neighboring
`contacts/access.ts:3,90-99` also imports `FastifyReply` and returns a 403 via
`sendApiError`. `routes/comms/contacts.ts:38,98,205`,
`routes/comms/contact-agent.ts:7,26`, and
`routes/comms/contact-suggestions.ts:14,87` call these service-level
translators. The service error is already a distinct value (`ContactActionError`)
that the route can catch; the service also carries HTTP status numbers, so the
transport dependency is duplicated in both the error shape and the sender.

Recommended remedy: leave domain refusal codes/details in the contact service,
and put code-to-status/envelope translation in a route-owned adapter shared by
the contact routes. Keep the authorization/read predicates in
`contacts/access.ts`. Benefit: service tests can assert refusal semantics
without a Fastify reply, and the route layer once again owns HTTP response
formatting as specified by `docs/architecture.md`.

- [ ] Remove Fastify and `sendApiError` imports from contact service modules.
- [ ] Keep one route-owned mapping for `ContactActionError` and forbidden
      contact standings.
- [ ] Cover service refusals and route status/envelope mapping in the focused
      contact tests.

### 5. Local password authentication is a Fastify route handler housed in `services/`

`api/src/services/local-password-login.ts` previously imported Fastify,
`sendApiError`, `RouteDeps`, and the route-owned `IssueRefreshCookie` type.
`authenticateLocalPassword` handled refusals, cookie issuance, and response
construction despite its service location. It now receives credential fields
and narrow collaborators, returns a typed refusal or authenticated result, and
keeps the UOA-bound identity/organisation refusals and local bootstrap behavior.
`routes/auth-login.ts` maps that result to the existing status/envelope and
issues the refresh cookie. The existing focused mode gate continues to verify
the public route behavior.

- [x] Make `authenticateLocalPassword` independent of Fastify request/reply
      and `RouteDeps`.
- [x] Move the reply envelopes and cookie writing to the auth route.
- [ ] Preserve route-level coverage for all refusal statuses and add focused
      use-case coverage for credential, UOA binding, and successful admission.
### 6. Gmail's undo window is parsed independently in three API modules

**Priority: medium.** The one documented setting `NESSIE_GMAIL_UNDO_WINDOW_MS`
and 15-second default (`docs/google-workspace.md:66`) are read independently
by `api/src/routes/connected-mail.ts:44`,
`api/src/routes/gmail-drafts.ts:34`, and
`api/src/services/mail-compose-card-send.ts:113`. The first two define a local
`UNDO_WINDOW_MS`; the agent-card send path parses the same environment variable
inline. The setting controls the same held-send window, but there is no shared
parser or `@nessie/config` field to ensure all three entry paths validate and
interpret it identically. All three use `Number(raw ?? 15_000)`, so a malformed
or non-positive configured value is neither rejected nor reset to the
documented default. `@nessie/team-admin` only creates the hold when `holdMs > 0`
(`packages/team-admin/src/gmail-drafts.ts:436-437`); malformed input becomes
`NaN`, and a non-positive value bypasses the undo window, silently changing a
human send into an immediate send.

Recommended remedy: give the API one named configuration accessor for the
undo window, validate it as a positive finite duration (or reject invalid
configuration explicitly), and use it in the two routes and card-send path;
retain the `sendDraftForUser` `holdMs` parameter as the package boundary.
Benefit: direct draft sends and agent-card sends share the documented undo
window and cannot silently drop it due to a malformed setting.

- [ ] Add one owner for the API undo-window setting and its default.
- [ ] Replace all three local reads with that owner.
- [ ] Verify the effective `holdMs` through draft-route and agent-card send
      tests, including configured, malformed, zero, and negative values.

### 7. Service dependency types pointed back into route composition

The architecture baseline previously recorded 15 service-to-route edges across
agent-card/store, webhook removal, SMS authority, custom themes, disclosure,
local-password, mail and ops-health. These service functions now declare the
specific Prisma, realtime publisher, encryption, memory, mail and configuration
capabilities they consume. Rate-limit bucket naming and bucket-to-rule policy
now live in `services/rate-limit-policy.ts`, shared by auth route adapters and
ops reporting. `health.ts` and `access-check.ts` also expose focused route
contracts; the access-check test now satisfies its route contract rather than
casting a partial fake to the application-wide type. The symmetric mail route
import was a value cycle used only to share refusal-to-envelope translation;
that translation now lives in `routes/mailbox-connection-errors.ts`.
The Designer and newsletter loops now use the transport-neutral `ChatEventStream`
contract; `routes/sse-stream.ts` owns Fastify headers, SSE framing and response
close, verified through Fastify injection against successful and failing streams.
The request-admission use case returns typed decisions without Fastify;
`lib/request-admission.ts` extracts bearer/WebSocket request tokens, serializes
refusals and attaches actor context. The Kelpie sweep remains a service while
its Fastify interval/close registration lives in `lib/kelpie-housekeeping.ts`.
The actual Kelpie and local-inference WebSocket protocol adapters now live under
the named `realtime/` owner.

- [x] Remove the recorded service-to-route ownership edges and shrink the
      annotated baseline to zero.
- [x] Break the mailbox route-installer cycle through a shared HTTP error owner.
- [x] Narrow health and access-check route dependencies and their fixtures.
- [x] Narrow account and trigger route contracts and replace the broad
      `RouteDeps` accounts fixture cast with a typed capability contract.

## Naming and directory notes

The additional inventory did not support a generic naming or directory
fragmentation finding. Broad service families have explicit subdirectories
(`comms`, `accounts`, `automatic-membership`, `voice`), while a number of
single-purpose services remain at the API service root. Folder-local names such
as `comms/crm-records/service.ts` are anchored by their domain path and have
cohesive call sites. The findings above rely on demonstrated ownership leaks,
not the number of files or use of the word “service.” The pass found multiple
`Pick<RouteDeps, ...>` consumers as the parent audit separately covers; those
were not duplicated here.

## Verification performed

- Read `AGENTS.md`, `docs/architecture.md`, and the prior API architecture
  review; inspected the API composition root, auth, DB, queue, realtime, and
  representative service/package call paths.
- Reviewed and changed the listed ownership edges, request adapters and stream
  boundaries. `pnpm lint:api-architecture` passes with an empty baseline;
  `node scripts/lint-markdown-structure.mjs` passes. Typecheck and focused API
  Turbo tests remain pending in the bounded verification lane.
