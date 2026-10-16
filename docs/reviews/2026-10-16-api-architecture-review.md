# API architecture review and refactoring checklist

Reviewed on 2026-10-16 against
`95fa0a3860ed4042a13acb3bb8db8541eb920fee`. This document assesses architecture
and consistency: ownership, dependencies, naming, composition, inheritance,
contracts, identity, lifecycle and tests. Performance, query/index tuning,
third-party library selection and admin UI internals are separate reviews.
No product refactors are implemented by this change.

The continuing rules are [API architecture](../standards/api/architecture.md),
linked from the shared [architecture guardrails](../architecture.md) and
[AGENTS.md](../../AGENTS.md). This review is an open work register; its unchecked
items remain proposals for subsequent scoped changes.

## Assessment

Keep the modular Fastify application and functional service composition. The
API already has explicit route registration, a common request actor, shared
team predicates, common HTTP helpers, domain packages and explicit factories.
The inheritance survey found error specialisation rather than a service class
hierarchy. Introducing base controllers, base services, a dependency injection
container or a repository for every Prisma model would add architecture without
solving the observed problems.

The main inconsistency is ownership: a shared record can have two definitions,
a domain service can depend on route types or write HTTP, and read/configuration
code can import mutation/session behaviour. These make changes harder to reason
about even when current runtime behaviour works. The most consequential existing
gap remains the durable local copy of UOA-owned profile and membership data.
That requires an API-backed migration, not a naming cleanup.

## Coverage and current map

The inventory covers every tracked `.ts` file under `api/src`: **989 files**,
including **558 services**, **340 route files** and **34 contract files**. It
also identifies **738 `.test.ts` files** under the API tree. Counts describe
scope, not code quality or executed coverage. The review combines that inventory
and a relative-import survey with manual source walkthroughs; it does not claim
that every handler, query or security decision was exhaustively reviewed.

| Area | Current owner and role | Assessment |
| --- | --- | --- |
| App and lifecycle | `src/index.ts`, `register-api-routes.ts`, `lifecycle.ts` | Explicit factories and standalone startup; failed construction needs ownership work |
| HTTP | `src/routes/`, HTTP-specific `src/lib/` | Common Fastify registration, parsing, envelopes and error backstop; remaining convention drift |
| MCP | `src/mcp/`, `/mcp` adapter, outbound `/api/mcp/*` management | Separate protocol and management boundaries; preserve their different contracts |
| Realtime | `src/realtime/`, shared runtime transport and event publishers | Typed framing, delivery entitlement checks and app-owned connections |
| Use cases | `src/services/` plus domain packages | Functional composition is suitable; transport leakage and dependency cycles remain |
| Identity/access | Request admission, shared actor contract, UOA boundary and DB scope predicates | Fresh UOA role checks exist; durable identity/membership projections remain debt |
| Persistence/queues | Prisma through `@nessie/db`, transactional domain writers, canonical enqueue primitive | Reuse existing owners; no generic repository rewrite indicated |
| Contracts | API domain contract files, `@nessie/schemas`, domain packages, client-core types | Some client/public DTOs still have independent definitions |
| Tests | Fastify injection, typed/fake dependencies, PostgreSQL tests, source guards | Useful focused seams; broad dependency casts and real app construction limit stronger checks |

The detailed evidence is in the
[transport/contracts map](2026-10-16-api-architecture-transport.md),
[domain/composition map](2026-10-16-api-architecture-domains.md) and
[identity/mutation map](2026-10-16-api-architecture-authority.md). The composition
walkthrough includes every registered route family, including the five surfaces
registered directly by `buildApp`; it is not an endpoint-by-endpoint audit.
Sampled domains include auth, organisation/team administration, projects,
channels/messages, runs/workflows, knowledge/files, mail/Clients, connectors,
voice, agent cards/store/todos, billing and operational health.

Older reviews were leads to revalidate. In particular, the old claim that API
import constructs its server context is fixed (`api/test/api-composition-root.test.ts`).
The global error backstop and domain contract imports are also present. Do not
carry the 2026-09-05 review's counts or resolved findings into a new task as facts.

## Priority and sequencing

P1 means an existing authority invariant needs a designed migration. P2 means a
concrete ownership/contract/testability inconsistency worth a scoped refactor;
it does not assert an outage or exploit. P3 is a small cleanup to combine with
related work. Each item names its practical benefit and completion criteria.

| ID | Priority | Work | Benefit |
| --- | --- | --- | --- |
| A01 | P1 | Remove durable UOA profile/membership authority | Live UOA decisions no longer depend on stale local projections |
| A02 | P2 | Share authoritative public messaging/attachment records | Producer and consumer compile against the same fields and optionality |
| A03 | P2 | Separate HTTP adapters from domain services | The same operation can be invoked and tested without Fastify |
| A04 | P2 | Finish request-validation and failure-contract consistency | Callers receive deliberate typed refusals instead of accidental shapes/statuses |
| A05 | P2 | Narrow route and service dependency contracts | Dependencies remain reviewable and fixtures can be checked by TypeScript |
| A06 | P2 | Break contact read/assignment/evidence cycle | Read models and mutation maintenance have one-way dependencies |
| A07 | P2 | Break voice configuration/context/tools/session cycle | Session admission can depend on configuration without prompt assembly |
| A08 | P2 | Make partially constructed apps release resources | Failed startup has a defined cleanup path and can be exercised in tests |
| A09 | P3 | Remove the pure agent-todo re-export shim | Imports name the package that owns the operation |
| A10 | P2 | Enforce selected API dependency boundaries | New work cannot silently recreate the same ownership reversals |
| A11 | P2 | Give send-delay configuration one validated owner | Every mail-send doorway applies the same explicit duration policy |

Plan A01 as a separate migration programme using its existing debt plan; do not
hold every smaller consistency change behind it. Pair A03 with A05 by domain.
A06 and A07 can be independent scoped refactors. A02 needs coordinated API and
consumer type changes. Give A10 a narrow existing-edge baseline before or with
these refactors, then shrink it as they land. A11 is an independent bounded
configuration change. Avoid a bulk rename/move PR or
combining this whole register into one implementation task.

## Findings and acceptance criteria

### A01 UOA-owned data remains a second durable store

`api/src/services/uoa-profile-mirror.ts:3-20,30-60` explicitly writes verified
provider profile values to local `User` fields. `buildMeResponse` returns those
fields (`api/src/services/auth.ts:336-343,388-398`). Calling this a
non-authoritative mirror does not satisfy the prohibition on durable copies.
`request-admission.ts:99-135` also rejects local deactivation or an absent bound
organisation membership before asking live UOA. Fresh UOA roles replace local
roles afterwards, so this is **not evidence of privilege escalation**; stale
local standing can instead prevent a valid live decision from being reached.

This revalidates the existing
[UOA identity authority debt](../plans/2026-10-13-uoa-identity-authority-debt.md)
and the [team model's migration boundary](../standards/team-model.md). The
[authority review](2026-10-16-api-architecture-authority.md) traces writers,
readers and detailed acceptance tests. Preserve stable subject/org/team bindings
and genuinely Nessie-owned extension data. Do not add compatibility tables,
profile fallbacks or another durable hierarchy.

- [ ] Inventory every bound-tenant identity/profile/membership reader and
  writer, including jobs, displays and resource access; give each a UOA API owner.
- [ ] Resolve bound-tenant profile and standing through UOA and bounded
  revocation-aware in-memory caches, with explicit outage behaviour.
- [ ] Remove the local membership-presence/deactivation prerequisite for bound
  tenants while preserving the exact live UOA gate and existing privacy rules.
- [ ] Deliver a resumable data/schema migration that removes duplicated values
  and projections, preserves stable references, and retains the genuinely
  unbound local-install path. Remove UOA-derived `ProjectMember` projections
  while preserving Nessie-owned project memberships and grants.
- [ ] Verify restoration/removal, role changes, profile updates, cache freshness,
  outages, cross-team/privacy rules and migration integrity through the existing
  auth/team focused gates and relevant local headless flows.

### A02 Public message and attachment records have independent definitions

`api/src/contracts/messaging.ts:43-124` owns runtime message/attachment schemas;
`packages/client-core/src/api-types.ts:209-239` handwrites the message type, and
`admin/src/lib/uploads.ts:28-47` handwrites attachments. API `hasThumbnail` is
required but optional in the admin type; the API also permits and maps
`emailMessageId`, which the admin type omits (`messaging.ts:101-124,166-177`).
Ignoring an extra field is not by itself a UI failure. The verified problem is
that an API contract change cannot reliably fail consumer compilation.

Move the public record to its existing suitable shared schema owner, infer the
types and use them from producer and consumers. API-only input schemas remain
API-owned. Follow the shared approval-record pattern already present rather
than generating a new central DTO barrel.

- [ ] One runtime schema owns each public message/attachment record; existing
  API, client-core and admin consumers import its inferred shape.
- [ ] Thumbnail optionality and email linkage agree with real producer output;
  internal/private fields remain outside the public record.
- [ ] Remove the duplicate definitions and validate representative serialization
  and consumer typing with focused schema/API/client checks through Turbo.
- [ ] Coordinate any admin implementation work with the separate admin review;
  run a browser journey only if an actual UI flow changes.

### A03 Transport concerns leak into services

The convention says routes adapt HTTP and services own domain operations.
Current contact examples include `services/comms/contacts/errors.ts:1,35`
(`FastifyReply` and `sendContactActionError`) and
`services/comms/contacts/access.ts:3,90` (`sendContactForbidden`); those remain
assigned to A06. The chat and newsletter loops no longer consume Fastify replies:
they use a transport-neutral event writer while the route-owned SSE adapter
retains headers, framing and close behavior. Local-password admission likewise
returns a domain success/refusal result and the auth route writes its existing
envelope and refresh cookie. Request admission now separates the typed token and
authority decision from the Fastify adapter, and socket protocol adapters live
under the named realtime owner. The expanded
[domain review](2026-10-16-api-architecture-domains.md) distinguishes adapters
to move from domain decisions to retain.

- [x] Move request/reply handling and stream framing for local-password login,
  Designer/newsletter and request admission to the owning route or named
  transport module. Contact error mapping remains assigned to A06.
- [x] Keep request admission and Designer/newsletter tool-loop decisions
  callable through transport-free typed inputs/results.
- [x] Keep local-password credential admission independent of HTTP and put
  cookie/response delivery in its route, retaining bound-UOA refusal rules.
- [ ] Preserve exact status, envelope, stream framing and close behaviour in
  Fastify/protocol tests, alongside focused domain decision tests.

### A04 Request validation and failure contracts still vary

The signed Remember callback uses `safeParse` and string-valued `{ error }`
responses at `api/src/routes/agent-memories.ts:185-205`, while siblings use the
common helpers. Its external caller contract must be checked before changing
it. SNS acknowledgements, MCP JSON-RPC, redirects and live streams have deliberate
protocol contracts and should keep them. A different transport is not itself a
REST consistency defect.

The [transport review](2026-10-16-api-architecture-transport.md) records the
validation/failure walkthrough. Three additional inconsistencies have concrete
source paths:

- `projects.ts:307-326` and `teams.ts:284-306` cast member-add bodies and check
  `userId` truthiness rather than its runtime type. After the existing access
  gates, a truthy numeric value can reach Prisma's membership lookup; invalid
  input can therefore become an unclassified 500. These casts are outside the
  shared guardrail's narrow single-UUID path exception.
- `lib/error-handler.ts:42-50` maps all escaping `ZodError` instances to 400.
  `routes/agent-index.ts:39,49` and `routes/alerts.ts:72` also parse server
  responses with Zod. An invalid service-produced response is thus classified
  as bad client input and bypasses the generic 500 logging path. This is a
  traced conditional behaviour, not a claim that current records are invalid.
- `packages/runtime/src/uoa-live-entitlements.ts:315-316`
  (`prepareUoaEntitlementRead`) throws ordinary errors containing
  `UOA_AUTHORIZATION_UNAVAILABLE` / `UOA_AUTHORIZATION_DENIED`. Consumers such as
  `routes/knowledge-body-disclosure.ts:28-32` and
  `services/agent-card-response.ts:323-327` compare message text to recover the
  decision. Renaming prose can change refusal handling; endpoint-specific
  status/concealment choices are valid and should remain local.

The target standard uses runtime schemas at input boundaries, typed domain
failures and route-owned HTTP mapping. Existing multi-outcome result unions are
not automatically errors, and selected global Prisma mappings remain a backstop.

- [ ] Give the Remember caller and receiver one request/success/failure owner;
  use the ordinary envelope or document an explicitly typed internal protocol.
- [ ] For each changed family, validate body, path and query inputs through its
  schemas and preserve meaningful validation details. Convert both member-add
  bodies, sharing field schemas only where their semantics agree.
- [ ] Distinguish caller-input validation from server-response contract errors;
  a response-schema failure logs a server fault and returns a safe 500.
- [ ] Replace shared UOA sentinel message strings with a typed failure at the
  runtime owner and migrate all consumer mappers, preserving each surface's
  current denied/unavailable and concealment behaviour.
- [ ] Map every known domain failure deliberately; unknown failures remain
  server errors. Keep server-produced response-schema errors distinct from
  caller input errors.
- [ ] Verify malformed inputs, refusal codes/statuses, unknown failures and
  provider-specific acknowledgement/retry behaviour with focused route tests.

### A05 Dependencies are broader than the operation and fixtures can hide that

`api/src/routes/types.ts:29-87` still intersects `ServerContext` capabilities
with app resources into `RouteDeps`, which many route families use. The converted
service domains no longer import it: the 15 recorded service-to-route edges are
removed and the architecture baseline is empty. `health.ts` and
`access-check.ts` now declare focused route contracts, and the access-check test
uses `satisfies` instead of casting its partial fake through `unknown`.
`accounts-harness.ts` now satisfies a focused test contract rather than casting
its partial fixture to `RouteDeps`. Accounts and trigger setup/read/reply route
modules accept only the capabilities they use. The wider set of literal
`as unknown as RouteDeps` occurrences remains outside this tranche; the count
is lexical, not 90 proven defects.

Narrow dependencies by domain and actual capabilities, retaining the assembled
object at the composition root. Then test fixture completeness is checked when
the contract changes. Avoid replacing `RouteDeps` with a differently named
all-capabilities container or a generic test fake that silently supplies methods.

- [x] Each converted route family declares a focused `Pick` or domain-owned
  dependency contract; the composition root can still pass its assembled object.
- [x] Domain services in the converted families own their dependency types and
  import no route types.
- [x] The access-check and accounts-harness fixtures use `satisfies`; broader
  route fixtures remain for their separate contracts.
- [ ] Typecheck converted callers and exercise success/refusal paths, with
  database-backed coverage wherever transaction semantics matter.

### A06 Contact reads and mutations form a value-import cycle

The manually checked cycle is
`contacts/read.ts → assignment.ts → suggestion-rekey.ts → suggestion-rows.ts → read.ts`.
The read path calls `identityAssignmentViews` from the assignment mutation
module; evidence maintenance calls presentation code which reads summaries.
See [domain evidence](2026-10-16-api-architecture-domains.md) for every edge and
caller. Values are called after initialization; no current uninitialized-binding
failure was established.

- [ ] Give read-only assignment projections and suggestion-evidence parsing
  cohesive leaf owners; preserve mutation ownership and current semantics.
- [ ] The four modules no longer form a value cycle.
- [ ] Verify summary/detail/list, identity assignment, evidence re-keying and
  suggestion/merge behaviour through the existing contact gates plus import checks.

### A07 Voice session admission depends back on prompt composition

`voice-context.ts:16,90,121` calls the tool catalogue, `voice-tools.ts:16,210`
calls session behaviour, and `voice-session.ts:7,193` imports limits from the
context builder. This is a verified value cycle, not a demonstrated loader
failure. Session/configuration ownership should not depend on prompt assembly.

- [ ] Move limit resolution into a voice configuration leaf, independent of
  prompt/context assembly and execution lifecycle.
- [ ] Tool declarations/catalogue have a clear owner; the context builder does
  not serve as their alternate export path.
- [ ] Remove the cycle and verify voice-authority, catalogue and session
  behaviour through their focused gates, preserving existing wire contracts.

### A08 Failed app construction has no encompassing cleanup boundary

`buildApp` acquires a listening realtime hub at `api/src/index.ts:175` and a
local-inference listener/timer at `:201`. It then awaits plugin registration
(`:218-235`) before installing its resource-close hook (`:273-277`). Further
fallible setup includes credential-separation validation (`:293`) and route
registration (`:333`). The function has no enclosing rollback/cleanup path. A
rejection does not return the app handle, and merely installing an `onClose`
hook does not invoke it on construction failure.

This is a source-confirmed ownership gap; the review did not inject failures
or demonstrate a production leak. `api/test/api-boot-no-seeding.test.ts:13-22`
explicitly uses source assertions because a real build starts resources.
Retain the clean-import/standalone split while making resource acquisition and
failed construction exercisable through focused factories.

- [ ] Every successful acquisition immediately gains an owner/cleanup path;
  failures before return release acquired app-owned resources exactly once.
- [ ] Inject the resource factories needed to fail construction without real
  listeners/providers, without adding a general dependency injection framework.
- [ ] Tests cover failure after each resource boundary, successful close,
  independent apps, readiness/drain behaviour and embedded-worker ownership.
- [ ] Run the existing composition-root, readiness, maintenance and lifecycle
  checks through the appropriate Turbo selection; keep reconciliation semantics.

### A09 A pure service shim obscures package ownership

`api/src/services/agent-todos.ts:1-19` only re-exports `@nessie/team-admin`.
Its route imports that shim (`routes/agent-todos.ts:49`) while already importing
another todo operation directly from the package (`:4`). Delete this extra
path when working on the family. Mixed modules with real API operations, such
as `services/approvals.ts`, are not equivalent pure shims.

- [ ] Import the todo operations directly from their package owner and remove
  the unused shim; preserve its public package contract.
- [ ] Run the affected todo route/service checks; do not expand this into a
  blanket removal of adapters that perform real application work.

### A10 API ownership rules need a mechanical check

The repository already enforces file size, egress and mutable-state invariants
in `eslint.config.js`; admin import direction has its own root lint script.
The current API-to-route service type imports and value cycles pass through
those checks because they do not enforce this boundary. Adding more prose
without a focused ratchet would leave the same failure mode open.

- [x] Enforce no service-to-route/root imports, including type-only imports,
  with a small explicit baseline for existing edges and ownership annotations.
- [x] Check value-import cycles separately from type-only cycles; support the
  actual TypeScript/ESM syntax rather than treating a regex survey as a compiler.
- [x] Regression fixtures prove the gate catches a new forbidden edge/cycle
  and rejects stale or growing baseline entries; production builds remain lint gated.
- [x] Add any new gate to [focused gates](../testing/focused-gates.md), shrink
  entries with refactors, and leave browser/component rendering out of CI.

### A11 Mail-send delay configuration has three independent owners

`NESSIE_GMAIL_UNDO_WINDOW_MS` is parsed separately in
`routes/connected-mail.ts:44`, `routes/gmail-drafts.ts:34` and
`services/mail-compose-card-send.ts:113`, each through `Number(raw ?? 15_000)`.
The package operation holds only when `holdMs > 0`
(`packages/team-admin/src/gmail-drafts.ts:436-437`). A malformed duration
becomes `NaN` and silently bypasses the hold; zero/negative values do too.
This is duplicated configuration policy and weak validation, not a proposal to
make sends faster. Preserve the route's deliberate `immediate` request option.

- [ ] Resolve the API's undo duration through one named configuration owner
  with a documented finite/positive value policy and default.
- [ ] Replace the three ambient reads with that resolved value, retaining the
  package's explicit `holdMs` input and intentional immediate-send action.
- [ ] Test ordinary/configured sends and malformed, zero and negative settings
  through both route and card-send entry points; document any intentional
  zero-duration configuration before deciding its validation semantics.

## Follow-up implementation status

Status reconciled on 2026-10-16 against integrated source at
`5373a219f6a1ab24b4014c7f7a35c309ea2949db`. The assessment and original
acceptance list above remain the dated baseline; this section records later
implementation evidence and current verification limits. It is not a combined
acceptance sign-off. A01 remains open under the authority owner; its migration
and preflight evidence belong in the authority review.

| Area | Current implementation evidence | Verification and remaining acceptance |
| --- | --- | --- |
| A01 | The authority/data migration remains in progress. | Open. Final migration and preflight evidence are owned by the authority writer; no A01 completion is claimed here. |
| A02 | Public message and attachment records now use the shared schema owner. | Shared-schema checks (2/2) and team API check (1/1) passed in the earlier scoped run. Full API, client-core and admin consumer typing remains unverified. |
| A03 | Local-password admission, request admission and Designer/newsletter loops use transport-neutral decisions; route/protocol adapters own HTTP and stream framing. | Earlier focused API transport (51), runtime (8) and worker (2) tests passed with zero skips. The current integrated gate did not reach tests because a build prerequisite failed; preserve the exact transport acceptance check as open for the combined run. |
| A04 | Member-add routes use runtime input parsing; server response-schema failures are separated from caller validation; a typed UOA entitlement failure exists. | Consumer migration for UOA authorization is still in progress. Malformed-input, response-fault and refusal mapping acceptance remains open pending focused route evidence. |
| A05 | Converted route families and services use narrower dependency contracts; access-check and accounts harness fixtures use `satisfies`. | Whole converted-caller typecheck and success/refusal verification remain open. The current API-wide typecheck did not complete. |
| A06 | Contact assignment views and suggestion evidence have leaf owners; the reviewed value cycle is removed. | Earlier per-area run passed 27 database tests plus lint and typecheck. The final integrated contact gate remains pending. |
| A07 | Voice limits have a configuration owner and the reviewed value cycle is removed. | Source and lint checks passed in the scoped run; voice-authority/runtime verification remains pending. |
| A08 | App construction uses reverse-order cleanup, an early Fastify close hook, and retained Prisma leases. Worker starts retain their own leases, including embedded starts; worker stop drains resources before releasing its lease. Resource-owner and worker-lifecycle tests are present. | At source SHA `5373a219f6a1`, API lint and changed-file ESLint passed. Prisma generation and migration deployment passed (624 migrations) against the isolated verification database. The worker Turbo build stopped before worker at `@nessie/browser-cloud#build` after 15/19 tasks, so the lifecycle gate did not run at that revision. Subsequent integration updates below report that blocker fixed and the signal/nack changes integrated; the final lifecycle gate result is still pending. |
| A09 | The pure agent-todo service shim is removed and the route imports its package owner. | Source-only evidence; the focused todo route/service gate remains pending. |
| A10 | The compiler-backed architecture checker and its regression fixtures are integrated. | Checker tests passed 7/7 with zero skips; the check reported zero service-to-route/root edges and zero value-import cycles, including its inline-import regression. Mark this area complete. |
| A11 | Gmail undo-window parsing has one configuration owner and send paths receive the resolved policy. | Earlier scoped run passed 17 Gmail-send and 22 mail-database focused tests, plus lint and typecheck. The final broader API gate remains pending. |

The A08 build at `5373a219f6a1` ran on Maxis from the dedicated verification
checkout, with `DATABASE_URL` pointed through its own SSH tunnel to the
isolated database `nessie_api_architecture_lifecycle_01a1452f`. Its original
`@nessie/browser-cloud` diagnostics are recorded in
`%TEMP%/nessie-a08-5373a219f6/worker-build.log`. No lifecycle test result is
claimed from that blocked run.

The latest integration update identifies root revision
`be0acaead881e503d0d5040b9218093f80e1fe8a`. It reports the worker signal and
bounded-nack changes integrated through `e7323ae244`; the browser-cloud helper
dependency fix (`c72`) passed its focused 4/4 check on Maxis, and the required
spreadsheet reader change (`fbb`) is integrated. The complete lifecycle gate
has not yet reported a final result. API transport callers (`3d756`) and
nullable-contract changes (`f6`) are next to integrate, with domain API callers
still pending. Keep the full compile and lifecycle gate open until those callers
land, then use the integration worktree's current source rather than rerunning
the stale `5373a219f6a1` selection.

The assigned lifecycle verifier also exercised its clean branch at
`547fbb6d2f799dbfd4f6ce48f1d6d7e0382ba41b` on Maxis. The regular Turbo
`test:app-lifecycle` task stopped before tests at the browser-cloud build
prerequisite. A diagnostic `--only` run executed 21 tests: 18 passed, 3 failed,
and 0 skipped. The database-backed embedded-worker release case passed and
proved the API Prisma client remains usable until the API releases its own
lease. The owned-context Fastify constructor-failure test exists, but its test
module could not load because `account-grant-write.ts` imports the missing
`sendMailboxConnectionRefusal` export from `mailbox-connections.js`. The API
import-purity smoke hit the same module error. The standalone signal-ownership
case failed against stale `worker/dist/index.js`, which still uses anonymous
signal listeners; rebuilding worker source is blocked by the integrated
nullable-consumer type errors. Logs on Maxis are `%TEMP%/nessie-api-lifecycle-547f-normal.log`,
`%TEMP%/nessie-api-lifecycle-547f-only.log`,
`%TEMP%/nessie-worker-build-547f-only.log`, and
`%TEMP%/nessie-worker-build-837078055.log`. This older branch result does not
close A08; rerun the full gate on the updated integration tree after its
package build and API import errors are resolved.

## Naming and inheritance decisions

New code uses kebab-case files, camelCase operations, PascalCase types/schemas,
`register<Domain>Routes` for a family, and explicit domain-owned dependency
types. A single-route registrar may deliberately use `Route`. Public URLs,
stored identifiers and package exports do not get renamed for visual symmetry.
Keep established domain verbs when `get` versus `load` has no semantic difference.

Inheritance currently serves named `Error` families, including the narrow
`HubSpotHttpError extends CustomerProviderError`; the audit found no service
inheritance problem to fix. Continue composing functions and structural types.
No checklist item calls for base classes, mass function renames, a whole-tree
folder migration or a new generic repository/event system.

## Verification and limits

This documentation change is verified with source walkthroughs, current
file/symbol checks, a whole-source structural inventory, manual classification
of candidate import cycles, Markdown/link checks and translation lint. Source
inventory includes type-only edges and lexical matches, which were not treated
as runtime defects without tracing the actual value imports.

Local Windows documentation checks passed: `node scripts/lint-markdown-structure.mjs`
(910 tracked Markdown files), `pnpm lint:translations` (all seven supported
locales), `git diff --cached --check`, and a relative-link check of the seven
changed documents (180 local targets). The link/inventory scripts were audit
scratch tools; they are not installed architecture gates.

No API build, package tests, database migration, server or Playwright run is
required for prose-only changes under the repository's verification-scope rule;
none is claimed. Listed tests/gates are future acceptance checks for refactors,
not results of this audit. This is not a full security audit or proof that
uninspected code has no defects. Keep the report open until its scoped
implementation items have their own evidence and verification.
