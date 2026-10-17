# API architecture review and refactoring checklist

Reviewed on 2026-10-16 against
`95fa0a3860ed4042a13acb3bb8db8541eb920fee`. This document assesses architecture
and consistency: ownership, dependencies, naming, composition, inheritance,
contracts, identity, lifecycle and tests. Performance, query/index tuning,
third-party library selection and admin UI internals are separate reviews. The
assessment remains the dated baseline; implementation and acceptance through
2026-10-17 are recorded below.

The continuing rules are [API architecture](../standards/api/architecture.md),
linked from the shared [architecture guardrails](../architecture.md) and
[AGENTS.md](../../AGENTS.md). This review is the A01–A11 implementation and
acceptance register. A checked item records verified evidence; source landing
alone does not close a criterion.

## Original assessment (2026-10-16)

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

## Original audit coverage and map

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

These priorities preserve the original assessment. The current authorized work
integrates the A01–A11 source changes in one run, while keeping each acceptance
criterion reviewable. A01 remains a release gate until its readers, writers,
call and browser evidence close. Do not treat code landing or a successful
unrelated gate as completion of another row.

## Findings and acceptance criteria

The finding descriptions retain the dated audit's source references. The
checkboxes and current implementation table track subsequent acceptance; a
removed file in a finding is historical evidence, not an instruction to restore it.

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
- [x] Deliver a resumable data/schema migration that removes duplicated values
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

- [x] One runtime schema owns each public message/attachment record; existing
  API, client-core and admin consumers import its inferred shape.
- [x] Thumbnail optionality and email linkage agree with real producer output;
  internal/private fields remain outside the public record.
- [x] Remove the duplicate definitions and validate representative serialization
  and consumer typing with focused schema/API/client checks through Turbo.
- [x] Coordinate any admin implementation work with the separate admin review;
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
- [x] Preserve exact status, envelope, stream framing and close behaviour in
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
- [x] Typecheck the browser-bound HTTP and agent-config fixtures with their
  actual package options and ambient declarations; execute their bound HTTP
  and selected-team database regressions. The focused compiler and runtime
  evidence is recorded in the [consumer inventory](2026-10-16-uoa-resource-reader-inventory.md#typed-fixture-and-split-verification).
- [ ] Complete the remaining converted caller review and success/refusal
  acceptance, with database-backed coverage where transactions matter.

### A06 Contact reads and mutations form a value-import cycle

The manually checked cycle is
`contacts/read.ts → assignment.ts → suggestion-rekey.ts → suggestion-rows.ts → read.ts`.
The read path calls `identityAssignmentViews` from the assignment mutation
module; evidence maintenance calls presentation code which reads summaries.
See [domain evidence](2026-10-16-api-architecture-domains.md) for every edge and
caller. Values are called after initialization; no current uninitialized-binding
failure was established.

- [x] Give read-only assignment projections and suggestion-evidence parsing
  cohesive leaf owners; preserve mutation ownership and current semantics.
- [x] The four modules no longer form a value cycle.
- [x] Verify summary/detail/list, identity assignment, evidence re-keying and
  suggestion/merge behaviour through the existing contact gates plus import checks.

### A07 Voice session admission depends back on prompt composition

`voice-context.ts:16,90,121` calls the tool catalogue, `voice-tools.ts:16,210`
calls session behaviour, and `voice-session.ts:7,193` imports limits from the
context builder. This is a verified value cycle, not a demonstrated loader
failure. Session/configuration ownership should not depend on prompt assembly.

- [x] Move limit resolution into a voice configuration leaf, independent of
  prompt/context assembly and execution lifecycle.
- [x] Tool declarations/catalogue have a clear owner; the context builder does
  not serve as their alternate export path.
- [x] Remove the cycle and verify voice-authority, catalogue and session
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

- [x] Every successful acquisition immediately gains an owner/cleanup path;
  failures before return release acquired app-owned resources exactly once.
- [x] Inject the resource factories needed to fail construction without real
  listeners/providers, without adding a general dependency injection framework.
- [x] Tests cover failure after each resource boundary, successful close,
  independent apps, readiness/drain behaviour and embedded-worker ownership.
- [x] Run the existing composition-root, readiness, maintenance and lifecycle
  checks through the appropriate Turbo selection; keep reconciliation semantics.

### A09 A pure service shim obscures package ownership

`api/src/services/agent-todos.ts:1-19` only re-exports `@nessie/team-admin`.
Its route imports that shim (`routes/agent-todos.ts:49`) while already importing
another todo operation directly from the package (`:4`). Delete this extra
path when working on the family. Mixed modules with real API operations, such
as `services/approvals.ts`, are not equivalent pure shims.

- [x] Import the todo operations directly from their package owner and remove
  the unused shim; preserve its public package contract.
- [x] Run the affected todo route/service checks; do not expand this into a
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

- [x] Resolve the API's undo duration through one named configuration owner
  with a documented finite/positive value policy and default.
- [x] Replace the three ambient reads with that resolved value, retaining the
  package's explicit `holdMs` input and intentional immediate-send action.
- [x] Test ordinary/configured sends and malformed, zero and negative settings
  through both route and card-send entry points; document any intentional
  zero-duration configuration before deciding its validation semantics.

## Current implementation and acceptance status

Final closeout recorded on 2026-10-17. Root reports integration
`e8ed0343fbb7c2f03b15477e638646a4743b31d4`; the browser branch's last code is
`423514a78d57d24fd0809c6b33772eebfebb1742`. This documentation update does not
merge root or extend a test result to a later revision. Work stopped at the
human's instruction; outstanding checks and failures below remain open.
The original assessment above is
the dated baseline. The user authorized the integrated A01–A11 run; the table
below keeps each benefit and acceptance boundary visible. A source change or
an unrelated passing gate does not close another criterion.

The final membership migration is accepted at SQL blob
`97b1342e8fbf44b03fc20f81aa964e240f76efad`: authority's pristine full-history
upgrade passed 2/2 with 0 skips, and root independently passed the same
pristine gate plus a normal deploy of all 625 migrations, also with 0 skips.
The migration has not run in production. A01 and release remain held for
remaining API/worker owner, responder and read-model acceptance and combined CI.
Current main added three WebsiteChat migrations (628); root c28 adds the executor
tenant guard (629). Both increments deployed normally on the retained browser
verification database. Neither is a production migration.
The 625 count above belongs to the recorded SQL97 cutover proof. The protected
external compatibility floor and non-rolling holder stop proof remain required.

### Final closeout evidence and holds

All raw logs below are retained outside worktrees under
`C:/Users/ondre/.codex/artifacts/nessie-api-architecture-20261017/` on Maxis
and Minis. Browser logs and screenshots use its `browser-closure-astra/`
subfolder. Counts apply only to the named source and gate.

| Source and scope | Terminal result and remaining limit | Raw evidence |
| --- | --- | --- |
| Browser `423514a78d57d24fd0809c6b33772eebfebb1742` | Existing normal API build finished 37/37, 4 cached, 5m0.024s; scoped ESLint passed. Normal deploy reached 629 on retained `nessie_api_browser_combined_20261017_c84`. Combined typecheck had no terminal summary at closeout; no current-source fixture/HTTP/schema pass is claimed. | `browser-423514a78d-api-build.log`, `browser-423514a78d-lint.log`, `browser-423514a78d-migrate.log`, `browser-423514a78d-types.log`. |
| Browser `cfd37f86792f51f3359acd61f19318835ec90852` | API build 37/37; combined API/admin/client-core/widget typecheck 41/41; seven selected fixture roots had 0 diagnostics using actual API options and ambient declarations. Private-resource authority 134/134 and WebsiteChat public 30/30 passed, each with normal Turbo 37/37 and zero skips/cancellations. WebsiteChat admin HTTP remained red: 16/19, three failures, zero skips/cancellations; normal Turbo 36/37. Later receipt/public-responder changes require fresh acceptance. | `browser-cfd37f8679-{api-build,types,fixture-types,private-resource,website-public,website-admin}.log`; durable compiler inputs: `check-website-fixtures-v3.cjs` and `browser-cfd37f8679-fixture-manifest.json`. Private-resource log SHA256 `21399c33a8353ffd23019a040b9b93d742d436f032f31a746225e89faebb6253`. |
| Browser rendered and unit consumers | Full admin WebsiteChat journey passed desktop and 390px at cfd, with 35 screenshots; physical controls, unnamed member and mobile preview were inspected. Widget journey passed at f455 with 29 captures. Ordinary admin 2738/2738, schemas 671/671 and widget 35/35 passed at f455, zero skips/cancellations, normal Turbo 13/13. This closes the obsolete Finder source assertion; mocked browser journeys do not close the API HTTP failures. | `browser-cfd37f8679-admin-e2e.log`, SHA256 `984b4e23b03fbd4a4031e779c69034f7965f28424ca8acca67a0e84c295796a8`; `browser-f455-widget-e2e.log`; `browser-f455-units.log`, SHA256 `fc64e700f762f04186133f7b9be7096bcee4c90b8a923ed4e1a239a68cfbb497`. |
| Root `5e056b7ed91377f96b38a626e75e580a6b194329` | Ordinary worker 2553/2553, zero skips; normal Turbo 33/33 and separate worker typecheck 33/33 passed. This supersedes the older 2549 count for this source, not the worker DB legs. | `root-unit-5e056.log`, SHA256 `C7289733658CCED70171A8C9E95A19EA83103480F0B27DF50485320B503F74BC`; typecheck log SHA256 `C4CB9EC8C5B47457E409764FE09C8FBE8F147D02A1604FB4BF0F5088E97D5E3B`. |
| Domains `9e77` and `15205`, independently read by root | At 9e77: landing 13, selected admission 114 and AgentStore 6 passed, normal Turbo 77/77. At 15205: system teams 3 passed, normal Turbo 75/75; Fedora POSIX 17/17 passed, normal Turbo 37/37 uncached, 11m9.738s. All have zero skips/cancellations. Changed memory/DeepWater/core fixture rerun and semantic probe were not completed. | `root-read-api-domains-9e77-focused.log`, SHA256 `11C48F76C5CD22A3D238E7ADF6AF0858F9A3B70DE9E16C064FADB63D27C06EC6`; system-team log SHA256 `32780E2B68AB55EAB636E6F6E6CB253BFE8B7AE6CF4077629B92DB81F0DD6F5F`; `api-domains-posix-15205.log`, SHA256 `DCD2DCF5B5A7F87661E9FC9A146B1953EEE3313B9E5991486D8159EF737D7E1B`. |
| Authority `47648ac668`, correction `c275` | Normal Turbo 78/79: API build/typecheck and SMS 3/3 passed, two pairing fixture failures remained. The typed assertion/cleanup correction c275 was not rerun because work stopped. Guarded normal deploy 629 passed only on its own `nessie_api_authority_pairing_83abb_20261017` database. | `authority-closeout-47648ac668.log`, SHA256 `5BD4C68E4D98B05A2A1A1482AB8A3D1BA45DBC3E80F538FABBDE9F8BB3C1EA1C`. |
| Transport `373a9e6768` | Normal Turbo 77/77; worker identity 33, API identity 26 and Meta 20 passed with zero skips/cancellations. This used the 628-migration database, not 629. Earlier broad context remains red at 9d: normal Turbo 76/78, worker 30 passed/7 failed/1 cancelled out of 38, plus four API failures. | `closeout-373a9e6768.log`, SHA256 `611FA5C93DC64C569BB4379F3A7B64B67289C61CE6EDED8E80A9F1CAC2EECCE3`; `api-worker-9d44a9a3d5.log`, SHA256 `22983B37FEAB235E713341EFA59E2C7E7348E14717CA1E74AD751E23E165ED25`. |

Root CI at 5e, run `39018034343`, remains red: API shards total 3764
(3645 passed, 110 failed, 9 skipped); worker DB1 total 469 (457 passed,
12 failed, 0 skipped); worker DB2 total 487 (455 passed, 31 failed, 1 skipped).
Later focused fixes have not established a green full suite. A01, remaining
A05 callers, final combined CI and release stay open; no final PR is authorized
by these results. The SMS NumberSetup type issue and reported EOF issue were
not repaired or rechecked during closeout.

The WebsiteChat admin failures at cfd were two PATCH 503 responses where the
strict assertions expected 200 and 500, and a bound Support 503 where 200 was
expected. Receipt-consumption corrections are committed after that proof;
Support publication's injected UOA transport handoff and current public
responder/null-hierarchy HTTP acceptance remain unverified. No assertion was
weakened to close them. The existing queued launcher was retired at stop;
the partial typecheck log is not a pass. No new verification was started.

**Local verification incident:** an earlier PowerShell URI interpolation
targeted an existing local test database literally named `=public` and applied
only the three existing WebsiteChat 14xx migrations, moving it from 625 to 628.
There was no production impact. That database is preserved: no reverse
migration, reset or deletion was performed. No named incident artifact exists.
The separately guarded pairing database's normal 629 proof belongs only to
that database; it does not validate the accidental target. SQL97 remains
immutable and no production migration has run.

### A01–A11 criterion summary

| ID | Benefit and implemented boundary | Verified evidence | Open acceptance |
| --- | --- | --- | --- |
| A01 | Bound human identity, profiles, roles and hierarchy are UOA-owned; persisted product references and grants remain separate. Local identity has an explicit unbound path, and the admin persists sensitive read snapshots only with positive `local-bootstrap` provenance. | Bound executor: 185/185, 0 skips at `a164903f0f81ffcfe85955bb6264da27e83be29a`. SQL `97b1342e…`: owner and independent pristine 2/2, 0 skips; root also applied all 625 migrations normally. Voice recovery: 34/34, 0 skips and normal Turbo 36/36 at `2f9cf9cbc424d7ac8807cf31978366a8dcfe6f52`. | Open. Root passed owner PUT 1/1 and normal Turbo 73/73 at `ff2ee6cd0e7ba6adcdb6492ecce0318b21f885bc`, with 0 skips. Remaining package owner/responder/read-model callers and current combined CI are still separate acceptance gates. The real API/worker agent-conversations journey passed at `39a906f2b31fa6ff94bb3e94cd4feda40e2be032`. No production migration has run. |
| A02 | API, shared schemas, client-core and admin consume one public owner per message/attachment/team record; nullable UOA labels and exact-team call records remain explicit. | At `726202d8f81542e00eec55db6fa7148021736b61`: schemas 663/663 with 0 skips; normal combined typecheck 40/40; full task-dialog and nullable-label journeys passed desktop/390px. Admin unit passed 2737/2737 with 0 skips at `494982973f34b2c351a93145c6fe75ca8140e6ba`. Read-cache passed at `7f5dfb7`; incoming-call passed at root `6129189`. | Focused public-record criteria and the reviewed admin handoff are integrated through `7c743717cb`. HubSpot nullable current labels now have HTTP and desktop/390px proof; DeepCRM now uses nullable current labels in both shared reads; its provider gate passes 166/166 at `bf331ab3c3`; admin physical-click verification passed at `a4a59480dc` on desktop/390px; final CI remains separate. The preserved earlier task-dialog failure was a fixture session-retirement race, corrected without changing the production overlay framework. WebsiteChat schema/unit and full rendered-flow passes are recorded above; its latest HTTP gate remains red. |
| A03 | HTTP adapters own request/response translation; application operations and protocol framing have separate contracts. | Root independently passed API transport 74/74 with 0 skips and normal API/team-admin build/typecheck 72/72 at `4feae7e4fcd5a13b58b2d6f4ec802becc4f3cc2e`. | Keep HTTP and protocol gates separate; final combined CI is pending. |
| A04 | Request validation and failure mapping distinguish caller errors, typed authority refusals, response-schema defects and retryable outages. | Root accepted 58/58 with zero skips at `2e1f8b6dadadea4e83e1da4c9a13b1f91a97f89c`, normal Turbo 73/73. It proves held-lock receipt consumption and changed-epoch refusal, superseding the historical root93 53/56 failure. | Focused request-contract acceptance is closed. Root accepted the newsletter/contact caller family at 476 (166/166, zero skips). Transport 373a subsequently passed Meta 20/20 within normal Turbo 77/77; final combined API acceptance remains separate. |
| A05 | Route dependencies name the capabilities each route uses. Browser and agent-config fixtures use branded IDs, a resolved encryption ring and complete typed contexts. | At `fd27b2dd9fd3cfc8c3cb7cac351fe9d43ac09fae`, targeted fixture compiler diagnostics are 0 with real ambient declarations; normal source typecheck passed 40/40, worker build 33/33, finance-browser API 55 + worker 32 with zero skips. The cross-team agent-update case passed in the ordinary worker run. | The two reviewed fixture gaps are closed. Transport’s PA owner fixture compiler probe passed with zero diagnostics at d966; remaining converted caller review/acceptance stays open. Root 5e subsequently passed ordinary worker 2553/2553, zero skips, normal Turbo 33/33. This does not audit every remaining caller or close worker DB failures. |
| A06 | CRM/contact reads, assignment and suggestion evidence have leaf owners with one-way dependencies. | Root API clients identity gate passed 30/30 with 0 skips at `6129189d4ce5606846b5bc317366e4118913adbb`. The later exact `e03ffe07b03202698c6b7c378873ade3bb66d85c` run passed API 38 + team-admin 24 = 62 tests with zero skips, normal Turbo 74/74 (70 cached), including bound assignees and UOA-only overview rows. | Keep the focused regression gate in place. |
| A07 | Voice configuration, call context, tools and session setup have one-way ownership. | Authority voice gate passed 34/34 with 0 skips on a fresh DB; root recovered the retained DB with 34/34 and normal Turbo 36/36 at `2f9cf9cbc424d7ac8807cf31978366a8dcfe6f52`. | Voice-authority and retained-row recovery are accepted; root’s newer voice gate passed 41/41 with zero skips and normal Turbo 75/75 at `c330aac597b3f7c76a5dfdb2a1a9e2edb788fb91`. Root separately passed the API catalogue/call family 18/18 at `7c743717cbb56dd457d4884f24296792cf0ce720`, within normal Turbo 83/83 and 107/107 total tests with zero skips. Those 107 comprise owner API 1, PA owner worker 1, catalogue/call API 18 and worker product 87; they are not 107 voice tests. |
| A08 | Partial app construction and worker shutdown release resources along explicit ownership paths. | Root API 33 + runtime 4 at `e063`, plus transport worker 20 at `135195`, passed 57 unique tests with 0 skips. Root later repeated API 33 and worker 20 at `93d2c92e6a824c2f92a4ce061bd94b5221921d9e`, also with 0 skips; these are repeated coverage, not 53 additional unique tests. | Keep lifecycle regressions; this proof does not replace remaining identity-reader gates. |
| A09 | Agent-todo imports point to the package owner instead of a re-export shim. | Root accepted the expanded todo gate at `f752`: 21/21, zero skips. The earlier 1d60 route-size/todo proof remains historical. | Keep the focused gate in place. |
| A10 | Compiler-backed rules prevent API ownership reversals and value cycles. | Root independently reported 0 service-to-route/root ownership edges, 0 value cycles and 7/7 regressions at `4feae7e4`; final combined CI remains pending. | Keep the boundary and regression gates in CI. |
| A11 | One validated owner supplies the mail undo-window duration to every send doorway. | Mail gate passed 40/40 and Gmail gate 17/17 with 0 skips. Later worker mail/client fixture gate passed 207/207 with 0 skips and uncached normal Turbo 34/34 at root `bfc3d06bb4baed3fdc735235bb66ddcef674cdef`. | Keep mail configuration and send-path gates; the broad final CI run is not green yet. |

The current acceptance table also includes root's independent selected-team
admission at d04 (113/113), actual newsletter/contact readers at 476 (166/166),
alerts at af0 (23) and expanded 4ab (22), and PA fixture semantic checking at
d966 (zero diagnostics). Sharing at 849 passed 25 package plus 6 API cases;
its three old linear fixture-import failures remain distinct from those passes.
Root's terminal 54f proof passed typecheck 40/40, schemas 663/663, worker
Remember 10/10, and API build/platform-skills 39/39 with normal Turbo 37/37,
all with zero skips/cancellations. It predates WebsiteChat identity consumers.
Its goal gate remained red at 127/128: forced seed cleanup passed, while the
original helper used a module-captured obsolete model-provider endpoint.
Root 5e includes Transport's per-instance model configuration correction;
its source does not turn that historical goal gate green. Raw evidence:
`root-combined-54f.log`, SHA256
`82EB4496DB237401BC89581F53ED2D0E6AA7ABF9929B3CBD8080A7924BA0CE0E`.
The full API 5b diagnostic is `api-domains-5b78-full-api.log` (654,932 bytes),
SHA256 `93462DBA22C32C629F021A867CD31D717547F2A2C4D6CF1D34D0BC8662F15434`.
Root's fresh invitation/operational migration-scrub check remains pending.

Other browser results retain their own source revisions. Read-cache passed
on desktop/phone at `7f5dfb7bc9981480186fbed9a68240b887ddee07`.
Agent-conversations passed against the real API/worker at
`39a906f2b31fa6ff94bb3e94cd4feda40e2be032`; its earlier owner-FK failure is
superseded by that proof. The approved retained Maxis database uses the owned
55461 tunnel and trust-authenticated `nessie` role; a process must export its
`DATABASE_URL` each time. No credential blocker remains. Root also inspected
scrolled desktop/390px task-attachment captures at `39a906f2`; those focused
captures alone did not close the full task-dialog failure. The subsequent full
journey passed at `726202d8f8`, including a held-refresh regression and physical
Comment actions / Edit on both widths.
The bounded held-refresh follow-up passed the same full desktop/390px journey
at `486540d212b8467c799edd13c6675b0882079b35`; its deadline and unconditional
cleanup make a missing refresh fail diagnostically.

The API browser/session adapters now propagate the admitted human and exact
selected team, prepare canonical authority before locks and consume it inside
the mutation transaction. At `84e333ae18dec45b82aafe31cf701f490d4e4781`, all
13 API browser test files passed 55/55 with 0 skips/cancellations, including
bound HTTP and signed daemon import/replay proof. The historical normal Turbo
run was red (36/37) because ten local worker fixtures lacked stable owner
principals. At `110222ca477f188ac49db5cfdb8988dc9498f289`, the corrected
fixtures passed worker 32/32 and API 55/55, zero skips/cancellations, normal
Turbo 37/37. The normal worker build passed 33/33. Normal API typecheck passed
36/36 at `aade2f8d6c2bd76864b89b29d995ceced5315a1b`; scoped lint passed
at `84e333ae18`. Exact logs remain in the classified inventory.

The affected non-mail worker/runtime tranche also keeps genuine local
membership separate from stable attribution, and bound Kelpie fixtures start
with null profiles and zero copied memberships. It corrected the Agent
Designer's missing selected-team argument to `updateAgentRecord`; a real DB
regression refuses an organisation owner's sibling-team edit without changing
the row. Runtime ordinary acceptance passed 819/819, zero skips/cancellations,
at `6fdc328ea03d93322cad0b81610511fffc27ee73` (forced normal Turbo 3/3).
At `4daa2f1c53e0e47e91c491bef85eec4b35fe753c`, worker/runtime build and
typecheck passed 66/66, and worker ordinary units passed 2547/2549 with zero
skips/cancellations. Only the two excluded email-account fixtures failed;
that historical whole Turbo was red at 33/34. Root 71 carries the Transport
fixture correction; combined `8b08` acceptance below supersedes those two failures. No owned non-mail failures remain in this snapshot; broader
reader/DB/CI criteria remain open. The classified inventory records commands,
raw logs and the exact scope of each pass.

The historical broad API diagnostic baseline is CI `4fe`: `ci-4fe-api1.log`,
`ci-4fe-api2.log`, `ci-4fe-api3.log` and `ci-4fe-other-packages.log`.
The API shards reported 473 failures and 11 cancellations across all owners;
these are not all browser failures. The ordinary browser-cloud package later
passed 130 tests, with 7 optional external-provider skips and 0 database skips.
Admin units and schemas also have the focused passes above. None of these
results is a green combined CI run. Keep release held until the remaining
gates run on their final combined source. Exact browser-branch
commands, artifacts and API caller handoffs are in the
[classified consumer inventory](2026-10-16-uoa-resource-reader-inventory.md#browser-branch-verification).

Responder/read-model families and combined CI retain their assigned acceptance
work. Root independently passed refresh 67/67 with zero skips and normal Turbo
73/73 at `0e407d8b3e224fdb605a5b22f1cf9fccb2f91c1e`, and browser 87/87 with zero skips and normal Turbo 74/74 at `c2a86084124b530b683d022d5301d43adfb6989f`. A07's separate
catalogue/session family is accepted by the root API 18-test proof above. Root’s mail and authentication documentation splits supersede the earlier
1009-line Markdown failure. Root reported the current Markdown gate passing
959 documents; that structural pass does not establish runtime acceptance.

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

## Original audit verification and limits

The original 2026-10-16 documentation audit used source walkthroughs, then-current
file/symbol checks, a whole-source structural inventory, manual classification
of candidate import cycles, Markdown/link checks and translation lint. Source
inventory includes type-only edges and lexical matches, which were not treated
as runtime defects without tracing the actual value imports.

Local Windows documentation checks passed: `node scripts/lint-markdown-structure.mjs`
(910 tracked Markdown files), `pnpm lint:translations` (all seven supported
locales), `git diff --cached --check`, and a relative-link check of the seven
changed documents (180 local targets). The link/inventory scripts were audit
scratch tools; they are not installed architecture gates.

That original audit ran no API build, package test, database migration or
browser journey. Subsequent implementation proof is recorded in the current
acceptance table above. Neither the audit nor those scoped gates establish
that uninspected paths have no defects; A01 and release remain held.

## Accepted integration evidence and remaining review

Root integration `b1073d4e9025c0a0595f067e7e5589650fb7df4d` contains the
signed-in-account route correction: each cookie uses its own validated roster
for its current profile, with nullable local columns and no profile reads or
clearing on transient outage. Owner proof at `113a1cfde7549b876774e63a3ecffe9c22df2703` passed 114/114 with zero
skips and normal prerequisites 36/36 (`authority-signed-accounts-113.log`,
SHA256 `FE42B5B8648C0AB9645CDABE26ACC96BA5914265F7694D5392D1ABF01978D4B6`).
Root independently accepted b107: 114/114 tests with zero skips, normal
Turbo 73/73 (`root-accounts-b107.log`, SHA256
`4B7DEA1AEB3D5FD555597E04675F23DEBA2B27F1275D058DBE9AFD286FF0E46C`).

Root independently passed identity readers 107/107 with zero skips at `eb2a7589d0e66435b31fd83213cd491d2de5141d`,
with normal API/worker build/typecheck 73/73, 70 cached, in 5m8.495s
(`root-identity-eb2.log`, SHA256
`548EF2DBCD0799F9FA73C3B96736C0181B36B05F4BF0852AA020FC379AF8C3D2`).
This supersedes the missing KnowledgePageRecord compilation error in the
older 72/75 run. That older run’s 42 API principal/ticket tests passed; its
separate worker ticket-display FK failure still needs combined acceptance
of transport’s correction.

The historical domains `d9` diagnostic is superseded by `5b`: 3,717 tests,
3,538 passed, 170 failed, 9 skipped and 0 cancelled, with normal Turbo 35/35.
The private-resource 133/133 and provider 166/166 proofs supersede only their
respective families; neither makes the ordinary API gate green. Transport’s transaction-entry receipt, lock-tag,
question/ticket/owner and mail-reader corrections remain separately owned and
require their accepted combined proofs. The two email-account failures in the
historical worker 2547/2549 run are superseded by the executed combined
`8b08` worker gate below, after integrating the Transport fixture correction.
A01, the remaining A05 caller review and final release gates stay open.


### Fourth-worker typed-fixture and module-cap acceptance

At `fd27b2dd9fd3cfc8c3cb7cac351fe9d43ac09fae`, Maxis executed the
normal dependency graph: runtime 819/819, admin units 2737/2737, finance-browser
worker 32 + API 55, and tool authorization 42/42, all with zero failures, skips
or cancellations. The ordinary worker run again passed 2547/2549 with zero
skips: only the two Transport-owned email-account fixtures failed. The full
worker gate was red at 33/34 Turbo tasks. The retained historical log is
`browser-closure-fd27-worker-unit.log`; the executed combined `8b08` result
below supersedes those two failures.
Browser-cloud subsequently passed 130 tests with 7 optional external-provider
skips and 0 database skips at `daf7902da45c176fce0794dbd92e49a98a561450`,
normal Turbo 4/4. Its split recovery test retains the provider-failure assertion.

The full architecture diff against main `69301bcc43` contains 280 changed code
files in this worker's ownership, all at or below 500 physical lines. The
requested menu, harness, browser storage, replay, authorization and dispatch
splits preserve their existing responsibilities and test discovery. Exact
commands, compiler limits and package results are in the
[verification inventory](2026-10-16-uoa-resource-reader-inventory.md#typed-fixture-and-split-verification).

At `9254ed3b491d05b0c6d924b05c92584b16c750be`, the full headless
task-dialog journey passed on actual Maxis with desktop and 390px coverage,
including physical Comment actions → Edit, held-refresh release/session
retirement, attachments, viewer and Back. The scrolled image/PDF/external rows
and both menu captures were visually inspected. Raw log:
`browser-closure-9254-task-dialog.log`; screenshots are in the matching
`browser-closure-9254-task-dialog` durable artifact directory.

At `f8b158d0a17c44d854cd19b50a38002193c5a7cc`, the full local identity-label journey
passed at 1280px and 390px: project people, Knowledge access readout, merge
history, assigned queue, physical Finder Get Info/delete cancellation and the
HubSpot nullable-team selector. All ten captures were visually inspected;
no clipping or overflow was found. The Finder list now passes row/background
menu events to its existing menu owner. The earlier missing-handler failures
at `9254`/`64f47`, also present in main `69301bcc43`, remain historical evidence.

Current focused Finder units passed 21/21 with zero skips, normal Turbo 10/10.
Combined API/admin/client-core typecheck passed 40/40, 38 cached. Ten provider
fixtures passed a focused compiler using actual API options and ambient
declarations with zero diagnostics. Scoped ESLint passed 21 changed code files;
the complete owned diff now contains 300 code files, none above 500 lines.
Exact commands, raw logs and remaining provider failures are in the
[consumer inventory](2026-10-16-uoa-resource-reader-inventory.md#customer-import-and-hubspot-authority-closure).
A01, remaining A05 callers and combined release gates stay open.


### Root 71 accepted gates and remaining API boundaries

These independent results are scoped to their exact source. The raw logs are
durable on both hosts; their SHA256 values were checked during reconciliation.

| Source | Gate | Result | Raw log and SHA256 |
| --- | --- | --- | --- |
| `c330aac597b3f7c76a5dfdb2a1a9e2edb788fb91` | Voice authority | 41/41, zero skips; normal Turbo 75/75. A07 catalogue remains separately closed by root7c's API 18-test family. | `root-voice-c330.log`; `92E19AD9E1EB114106F9E8736E4EDAF93CB8E322F0961B8D0103AFD7B4AAFF47` |
| `a2a6f6fd19fa717a73eb8ab2c290170dd4db7a66` | Current label readers | 2/2, zero skips; normal Turbo 35/35. | `root-labels-a2.log`; `1CCF6DAA5190C7D418D5510E49BAC08A521871D074008307D5001CBC53ED3F7D` |
| `2e1f8b6dadadea4e83e1da4c9a13b1f91a97f89c` | Request contracts | 58/58, zero skips; normal Turbo 73/73, 15 cached, 12m2.156s. Supersedes root93's 53/56. | `root-requests-2e1.log`; `C6B332BDA0C2F6615E7CDFEDBC1B71D98C8907B573F07E77FF1D98D5768A555B` |
| `0baecab654b03bcbf077b7ec8b5802a2a031f3ba` | Knowledge ordinary package | 238/238, zero skips; normal Turbo 15/15, 14 cached, 32.955s. | `root-knowledge-0ba.log`; `27AED0D63BE51446C4E8606EEDF2E4D4615DF0545001C19D275ECFFA1A328C99` |
| `c7f6f890ad742cc551da780962ad42fda0378275` | Selected-team admission and usage | **Red:** admission 107/113, usage 5/5; normal Turbo 36/37, 35 cached, 1m47.039s. Historical failure, superseded by the independent d04 admission gate below. | `root-selected-c7f.log`; `B0143D95818C6FB8E5BF04E4A1294E069D5879B7FE50CF446AD0234B394F9C4F` |

Authority's integrated 701 source passed refresh 67/67 and transport 80/81;
all owned label/account cases passed. Its remaining shared-channel case needs
Domains' channel preflight correction on combined source. The raw log is
`authority-api-70164-final.log`, SHA256
`10EFFC69899FA8E5CFF2A3286AFACDD52BCE373A89580D3AA2F8EDAC5A713EC9`.
The six c7f selected-team failures are historical: root d04 independently
passed all 113 admission cases after the canonical roster dependency reached
request reads. Newsletter/contact caller proof and the PA fixture semantic
probe are also accepted below. Meta and combined API/CI acceptance remain
separate gates. A01 and release stay held; SQL97 acceptance and the deployment stop-proof
policy are unchanged. No production migration has run.

### Combined ordinary worker acceptance after root 71

At `8b08b6b28897374f9d1f56c3fd54994aa3b85422`, actual Maxis ran
`pnpm exec turbo run test:unit --filter=@nessie/worker --concurrency=1`
with the retained migrated database and synthetic encryption ring exported.
All 2549 tests passed: zero failures, cancellations or skips. Normal Turbo
passed 34/34 tasks, 7 cached, in 15m33.467s. The raw log is
`browser-closure-8b08-worker-unit.log`, preserved on both hosts outside the
worktrees. This closes the two historical email-account fixture failures;
it does not establish acceptance of the other worker DB legs or combined CI.

### Root deed acceptance boundary

Root integration `deed76ec69c9e1270c632828df7a08d270736cca` contains the
current label/admission corrections and module splits. These later proofs
supersede the specifically named diagnostics, without implying final API/CI
acceptance. Every listed test result has zero failures, cancellations and skips.

| Source | Accepted scope | Normal graph and raw evidence |
| --- | --- | --- |
| `d04d7fc8320aab3fab70b086301d7d77d594af50` | Selected-team admission 113/113; separately selected authorized targets may differ from the identity's ambient active team. | API build/typecheck and Turbo 73/73, 66 cached, 3m57.22s. `root-selected-d04.log`; SHA256 `364A310034153E86B7691999917A5F07390F7BA1A62B0119D5BCC66BD36789F7`. |
| `476313ba9f51a94028561e324da71cd50e84fa30` | Actual newsletter/contact readers 166/166: API newsletter 37, team-admin newsletter 14, worker newsletter 53, API Clients 38, team-admin Clients 24. | Turbo 40/40, 31 cached, 7m27.506s. `root-readers-476.log`; SHA256 `B7E87B6D7D9985385FE953719CED7429EBE36C9EDC2C910ACC36939A19BC8B4F`. |
| `8bcae5b592eec48662719a0525499ae203416fe6` | Schemas 663/663. This predates the later agent-records, HubSpot and DeepCRM changes. | Turbo 1/1, 14.876s. `root-schemas-8bc.log`; SHA256 `7E5A89D330886E08120D044764C35E1B6E9FA60D1B1EC417CE715445D00B3DE2`. |
| `d96678f862b476e17b69f9ccac030e08a3e402dc` | PA owner fixture: zero focused compiler diagnostics with actual worker options, ambient declarations, syntax and semantic checks. This closes that A05 fixture criterion. | `pa-fixture-semantic-d966.log`; SHA256 `F2F53AFA8CDB18459A5957C6AC5EBAA6E46FDBE3790F596256EC05E5D8AC4656`. Separate owner runtime proof: PA 1/1 and mail 40/40. |
| `5a8d861c096f0249c1cf85b78d3ce9316cea12d7` | Executor cancellation 14/14 after module splits. | Build/typecheck Turbo 36/36; `authority-cap-5a8.log`; SHA256 `00BFC9D9EC48463044D3229971D5851BDA1ADA08164AEEBAE6B6FFB9BA55CD07`. |

The b044 CI diagnostic still has 76 API2 failures and 41 worker DB failures;
ordinary team-admin has 1349/1388 passes, 39 failures and zero skips. Its green
lint/build/typecheck/images/smoke/upgrade/executor/worker-unit jobs do not make
CI green. Root's earlier alerts gate at 9c9 is superseded by the durable af0 gate:
API build/typecheck plus user alerts 15/15, announcement 3/3 and selected-team
usage 5/5, all zero skips; normal Turbo 75/75, 8 cached, 11m24.139s. Source
`af0c8ea9e93b9945a40bf2a10913e009f9c1eea0`, raw `root-alerts-af0.log`, SHA256
`7A27E9326DFEC412461906B50AB9858F12373F648648A25DDEFFA242B8D3B771`.
A01, remaining caller review and release remain held. SQL97 acceptance and the
protected compatibility floor/non-rolling holder stop proof are unchanged;
no production migration has run.

### Provider and nullable-schema verification before WebsiteChat

Actual Maxis source `bf331ab3c3f58fb561eee219ea4b0fb6dda7b023` includes root deed and the
DeepCRM current-label HTTP fixture. The migrated retained database, UTC and
synthetic encryption ring were exported. All tests below had zero failures,
cancellations and skips; these are focused results, not final API/CI acceptance.

| Command | Result | Durable raw log and SHA256 |
| --- | --- | --- |
| `pnpm exec turbo run test:customer-provider-authority --filter=@nessie/api --concurrency=1` | 166/166; normal Turbo 36/36, 13 cached, 13m10.774s. Supersedes the two historical f8 DeepCRM failures. | `browser-closure-bf331-provider.log`; `886D6C90840B4A58B7A07227EC7108206FA0FF86FBD2BDC604773F8A6DA144CA` |
| `pnpm exec turbo run test --filter=@nessie/schemas --concurrency=1` | 663/663; normal Turbo 1/1, uncached, 12.561s. Includes the later nullable agent/HubSpot/DeepCRM schemas. | `browser-closure-bf331-schemas.log`; `CBF7429C77AF790C91DEB3CBB039818F4ACCB72756C52AF950732C59C29DF8FB` |
| `pnpm exec turbo run typecheck --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/client-core --concurrency=1` | 40/40 tasks, 11 cached, 6m6.718s. | `browser-closure-bf331-typecheck.log`; `0A9A5A8D1FE94E012B822E184D4B983E235D736336DC4F343E5AB22293D411F1` |

The new DeepCRM browser assertion at that revision expected obsolete two-team
switch copy and failed; its raw log and screenshot are retained. That harness failure is superseded by the full desktop/390px identity-label
journey at `a4a59480dc5710ac5098eb4e805a16802b1b3986`. It physically opens the
DeepCRM picker, asserts the exact selected team and absent sibling, and verifies
nullable people, HubSpot and Finder flows. Raw `browser-closure-a4a594-identity-labels.log`
has SHA256 `F200560FA945BE03EEB12C5E81D85000B7988BEF8AF70FC4D577ABC0CC4632B4`.
The 12 screenshots are in `browser-closure-a4a594-identity-labels/` under the
durable artifact root on both hosts; the new DeepCRM desktop/390px captures
were visually inspected without overlap or horizontal overflow.

### Executor and private-resource acceptance

Actual Maxis source `86809d826c08478a2a337d0a7c9d80e842fe794a` passed the
registered private-resource gate with the retained migrated database, UTC and
synthetic encryption ring exported. Normal prerequisites remained enabled;
the compiler heap was bounded to 5 GiB and Turbo concurrency to one.

| Command | Result | Durable raw log and SHA256 |
| --- | --- | --- |
| `pnpm exec turbo run build typecheck --filter=@nessie/api --concurrency=1` | 72/72 tasks, 70 cached, 58.09s. | `browser-closure-86809-api-build-types.log`; `CEF634DA55C566DB1E4571FB708908D89B27A0CB02D209629D90A69A11E357D0` |
| `pnpm exec turbo run test:private-resource-authority --filter=@nessie/api --concurrency=1` | 133/133 tests; zero failures, cancellations or skips, including zero DB skips. Normal Turbo 36/36, 35 cached, 8m33.335s. | `browser-closure-86809-private-resource.log`; `943D2DB0A5AA182E469D516A8EE3D24E50E71C2484B6D1D37505155084496443` |
| `node --max-old-space-size=5120 <artifact-root>/check-current-fixtures.cjs` | Sixteen changed API fixture/test roots, zero diagnostics with actual API compiler options and ambient declarations. This is separate from the source-only API tsconfig. | `browser-closure-86809-fixture-types.log`; `F2ED439EC71A1CF3B295EEA79A9BCFD2DF6BD93F8A4089A5DA81141E1BD37B6A` |
| `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs ui test/deep-crm-tool-picker.test.tsx` | Local-only rendering checks: 17/17, zero failures, cancellations or skips; no post-test document exception. | `browser-closure-86809-tool-picker.log`; `194BE37A0D7D7554D7E6EA142D16ED5BAF15103FB921C6A7DFB1E41B732A5D84` |

The API gate covers executor lifecycle and leases, private computer custody,
local-inference preparation/control/replay, private-agent homes and policy,
nested private references, and agent-document audience checks. The new bound
pairing HTTP fixture uses distinct local/external IDs, null persisted labels,
zero copied memberships and the canonical signed UOA transport. It proves
exact selected-team admission, owner-role non-bypass, nullable current labels,
403 refusal, 503 outage/malformed-body handling and stale-epoch refusal.
Retained local or external machine team references resolve their current name
without rewriting the stored reference. Genuine local fixtures seed principal
attribution separately from organization/team authorization.

Historical red logs remain preserved. The a4 run passed 129/131: withdrawn
pairing membership admitted an empty authority, and a workspace-promotion
fixture omitted local team membership. Both corrections passed at 598, whose
131/132 result instead failed the unchanged strict 100 ms notification test
at 128 ms. That assertion also passed in the current full 133/133 run; no
threshold or production timing change was made. The a4 tool-picker run had
17 passing checks followed by a document-lifetime exception; each test now
retires its own JSDOM window before restoring globals, and the current run
has no such exception.

Scoped ESLint passed. Markdown structure (959 files), seven-language translation,
admin-layer and test-discovery checks passed. The full owned diff against main
`69301bcc43` contains 324 changed code files, none above 500 physical lines;
raw static/cap logs share the `browser-closure-86809-` prefix. The unchanged
full task-dialog proof remains attached to `9254ed3b491d05b0c6d924b05c92584b16c750be`.

**Pairing write acceptance:** the API pairing adapter now prepares the canonical
executor read immediately before returning mutation authority, with the
admitted local selected team kept separate from the requested machine team.
Generic option and machine-name reads retain only their read contract.
Root 5e includes the package-side required receipt and selected/requested-team
contract. Authority owns its final held-lock, missing-receipt and exact-binding
proofs. API HTTP read/denial tests do not close that writer criterion. A01 and
release remain held.
