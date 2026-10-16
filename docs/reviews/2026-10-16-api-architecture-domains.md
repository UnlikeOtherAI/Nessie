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

## Verification performed

- Read `AGENTS.md`, `docs/architecture.md`, and the prior API architecture
  review; inspected the API composition root, auth, DB, queue, realtime, and
  representative service/package call paths.
- Reviewed the broad relative-import survey for `api/src` and manually
  classified the cycle edges in source. This was a structural audit only; no
  server, build, or test suite was needed or run because no code changed.
- `git diff --check` and `node scripts/lint-markdown-structure.mjs` are run
  before commit.
