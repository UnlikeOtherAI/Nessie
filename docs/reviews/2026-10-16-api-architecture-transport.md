# API transport and contract architecture review

**Scope:** current API route registration, HTTP/MCP/realtime adapters, request
validation and response contracts, and route/contract naming. This review is an
architecture consistency audit; it does not propose a performance project or
implement refactors. Findings below were checked against branch
`95fa0a386` and the assigned worktree on 2026-10-16.

## Assessment

The API has a sound transport spine: `buildApp` installs a common Fastify error
handler and request admission, `registerApiRoutes` is the explicit route
composition root, and `lib/api.ts` provides the preferred response, error and
Zod input helpers. The previous API review's fixes for typed error mapping,
response DTO parsing, and removal of the contracts barrel are present in the
current source.

The remaining verified inconsistency is at the admin/API DTO boundary. Some
client-facing DTOs are runtime schemas in `api/src/contracts`, while the admin
maintains structurally parallel handwritten types in `packages/client-core`
or `admin/src`. The `AttachmentRecord` shapes already differ. A smaller set of
route handlers also bypass the common error and validation helpers. These are
bounded follow-ups; this survey found no reason to replace Fastify, MCP's
protocol transport, SSE, or WebSocket with another framework.

## Transport and route-family map

`api/src/index.ts` is the composition root. It installs the JSON error and
not-found backstops, raw-body JSON parser, websocket plugin, global auth and
rate-limit hook, then calls `registerApiRoutes` (`index.ts:104,231,279,333`).
`registerApiRoutes` is a flat, explicit inventory (`register-api-routes.ts:182-391`)
that composes the following route families:

| Area | Registered families |
| --- | --- |
| Runtime and identity | health, homepage region, auth, users, profiles/avatars, presence/status, favorites, devices, web push |
| Channels and agents | channels, calls, agents, pinned agents, agent conversations/communications/suggestions, todos, memories, cards, activity, skills, agent store, agent email/mailbox/folders, agent model catalog/funding |
| Teams, organisations and access | teams, team members/provisioning/invitations/avatar, organisations/members/ownership, people, automatic membership, projects, scoped settings, secrets, disclosure grants, policies, audit log |
| Runs, workflow and tools | runs/steering, workflows, plans, task sets, execution environments, tools/bundles, approvals, outcome jobs, goals, ticket work, tasks and task activity slices, board/iteration/field/type/label/comment/attachment routes, resource locks |
| Knowledge and files | knowledge base/pages, files, comments, document triggers, finder/librarian, links, recent/shared pages, shares, spreadsheets, summary, tasks, transfers, uploads, connected mail and mailboxes |
| Connectors and communications | apps/registry/curation/connections, MCP management and OAuth, integrations/external agents, board sources, comms connections/CRM/import/contact/newsletter/SMS/customer endpoint/conversation/reply/message families, Gmail drafts, billing and ledger |
| Operational and specialist | dashboards, alerts, browser cloud/cookie imports, local inference, execution and model catalog, designer, feedback, announcements, web search, Kelpie, voice, platform skills |

`buildApp` also registers five intentionally separate surfaces after the
domain registry: inference control plane, inference model catalog, MCP
management, tool bundles, and platform push credentials (`api/src/index.ts:337-385`).
Together with the inventory above, these are all route registrations in the
Fastify app composition path.

This table groups every family registered in the composition root; it is not a
list of every URL. Several family registrars deliberately compose smaller
route modules: for example `registerThreadRoutes` adds message reads, replies,
reminders, activity, document streams and SSE (`routes/threads.ts:42-48,502`),
while browser cloud and knowledge do the same for their domain slices.

The public adapters have distinct contracts and purposes:

* **REST:** Fastify routes under `/api`. `lib/api.ts` defines
  `createApiResponse`, `sendApiError` and `parseInput` (`lib/api.ts:5-47`). The
  preferred success envelope is `{ data, meta? }`; errors are
  `{ error: { code, message, field?, details? } }`.
* **Inbound MCP:** `POST /mcp` is intentionally outside `/api`, to distinguish
  Nessie's inbound agent server from `/api/mcp/*`, which manages outbound
  connectors (`routes/mcp-endpoint.ts:13-17,82-90`). It uses MCP's
  Streamable HTTP transport and JSON-RPC errors; it is not a REST response
  envelope exception to normalize.
* **Realtime:** user notifications use `/api/activity` WebSocket and
  `/api/events/stream` SSE; thread message/thinking/document delivery uses
  `/api/threads/:threadId/stream` and document-stream routes. WebSocket
  messages are checked with `WsClientMessageSchema` and replies/events have
  their own typed schemas (`routes/activity.ts:62-78`; `@nessie/schemas`
  realtime contracts). Browser canvas, Kelpie, and local-inference daemon
  sockets are separate purpose-specific WebSockets. These long-lived channels
  correctly have transport-specific framing and lifecycle behavior; the REST
  error envelope does not apply after upgrade or hijack.
* **Provider callbacks:** signed SNS inbound mail, comms provider webhooks,
  board-source callbacks and public newsletter routes are HTTP endpoints with
  provider-specific acknowledgement and retry behavior. Their success bodies
  may intentionally differ from authenticated REST; failures should still be
  reviewed for information leakage and stable machine-readable meaning.

## Current canonical patterns

1. **Route composition:** route modules export `register...Routes(app, deps)`
   and the composition root supplies dependencies explicitly. This is an
   understandable discovery path even though the registry is large.
2. **Request boundary:** use `parseInput(schema, request.body/query/params,
   reply, field)` to produce a typed value and the standard validation error.
   The architecture guardrail allows a cast for one UUID-shaped path id, while
   requiring schemas for bodies and other path/query input
   (`docs/architecture.md:53-57`).
3. **Response boundary:** serialize a stable public record with its schema and
   `createApiResponse`; keep database rows and server-only fields behind that
   boundary. `approvals.ts` is a strong example: its record schema lives in
   `@nessie/schemas`, is parsed by API routes and imported by the admin, while
   `api/src/contracts/approvals.ts` only re-exports it.
4. **Error boundary:** translate expected domain errors in the route/domain
   mapper; let `registerApiErrorHandler` catch unrecognized failures and emit
   the same envelope with safe wording (`lib/error-handler.ts:35-101`). The
   `P2023`/`P2025` mappings are documented deliberate backstops, not evidence
   that handlers should throw Prisma errors as their normal contract.
5. **Realtime boundary:** validate client WebSocket messages and typed event
   payloads independently of REST, authorize scopes on subscription/delivery,
   and keep stream framing/cleanup in the adapter (`routes/activity.ts:16-91`,
   `routes/events.ts:22-112`, `routes/thread-stream.ts:16-95`).

## Findings

### P1 — Public record DTOs have two owners, and attachment fields already diverge

`api/src/contracts/messaging.ts` owns runtime `ThreadMessageRecordSchema` and
`AttachmentRecordSchema` (`:43-124`). The admin imports their TypeScript
counterparts through `@nessie/client-core`, whose `api-types.ts` declares
`ThreadMessageRecord` and other public shapes by hand (`:209-239`). The
attachment DTO is separately handwritten in `admin/src/lib/uploads.ts:28-47`.
This means the API validates its own view of a record but does not validate
against the type that the client compiles against.

The mismatch is observable today: the API attachment schema requires
`hasThumbnail` and can return `emailMessageId` (`api/src/contracts/messaging.ts:101-124`),
while the admin type makes `hasThumbnail` optional and has no `emailMessageId`
field (`admin/src/lib/uploads.ts:28-47`). The API mapper populates
`hasThumbnail` and `emailMessageId` (`api/src/contracts/messaging.ts:166-177`).
The extra field being ignored may be harmless in the current UI, but required
versus optional state and a missing field weaken review-time guarantees and
can cause producer/consumer changes to land independently.

**Canonical pattern:** place client-visible runtime schemas and inferred types
in the smallest owning shared package (`@nessie/schemas` when API and admin
consume them); API-only request types may remain in `api/src/contracts`. API
routes parse responses with the shared schema, and clients import its inferred
type/schema. Keep private/server-only fields out of that public record. The
approval record described above is an existing example.

**Benefit:** a field addition, nullability change, or secret-field exclusion is
reviewed once and checked at both process boundaries. This removes a current
schema/type mismatch without a generated-client subsystem.

**Priority:** high for records actively shared by API and admin; migrate by
domain when they change rather than undertaking a broad mechanical rewrite.

**Acceptance checklist (unchecked):**

- [ ] Move the shared attachment record schema/type to its domain-owned shared
  schema module; remove the competing handwritten admin type.
- [ ] Compare public message record producers, event payloads and admin types;
  give the cross-process record one runtime owner and derive types from it.
- [ ] Preserve server-only fields as separate internal types or explicit
  projection schemas; do not expose persistence-only data to satisfy typing.
- [ ] Add focused contract checks proving required/optional/null behavior and
  server-only field exclusion for each migrated DTO.
- [ ] Run the focused schema/API/admin contract suites through Turbo with
  `DATABASE_URL` set; no server or browser journey is needed for a DTO-only
  move unless the implementation changes a UI flow.

### P2 — A few machine-facing REST handlers bypass the canonical validation and error contract

The preferred helper maps validation failures to `VALIDATION_ERROR` and a
structured detail (`lib/api.ts:27-47`). The internal signed Remember callback
uses direct `safeParse` and returns string-valued `{ error: ... }` bodies for
unavailable, invalid, denied and unavailable outcomes (`routes/agent-memories.ts:185-205`).
These are not JSON-RPC or provider-required wire shapes: the handler is an
`/api/internal/...` route and imports the common API helpers for its sibling
REST handlers. A consumer expecting the documented error object cannot read
its `code`/`message`, and validation details are discarded. The SNS endpoint's
provider acknowledgment (`{ ok: true }`) is intentionally provider-specific;
its verification-failure response at `agent-email-inbound.ts:100-105` is
another ad-hoc error shape and should be treated as a callback-specific
exception, not as a normal REST example.

**Canonical pattern:** ordinary `/api` handlers use `parseInput` and
`sendApiError` for validation and failures. Keep provider callback
acknowledgements/protocol bodies separate where retries or provider contracts
require them, and document that exception at the adapter. A machine-only
endpoint can use its own contract only when the caller contract is explicit
and versioned; it should not accidentally resemble REST while omitting REST's
error fields.

**Benefit:** callers can make stable decisions from error codes rather than
route-specific strings; API errors remain consistently inspectable and
translatable.

**Priority:** medium. Confirm the Remember caller's contract and migrate the
internal callback; document the SNS exception and avoid exposing unneeded
verification detail.

**Acceptance checklist (unchecked):**

- [ ] Define the Remember callback request, success and failure contract in
  the owner package used by both caller and API.
- [ ] Use the shared validation/error envelope or an explicitly typed,
  documented internal protocol at that route.
- [ ] Document provider-specific acknowledgement/error semantics for SNS and
  keep them isolated from ordinary REST conventions.
- [ ] Ensure callbacks reveal no credentials, signed payloads or unnecessary
  verification diagnostics in public response bodies.

### P3 — Route registrar naming varies, but the composition model remains coherent

The composition root consistently calls route setup functions, but names mix
plural registrars (`registerAuthRoutes`, `registerThreadRoutes`) with
single-endpoint singular forms (`registerAuthLoginRoute`,
`registerTeamInvitationAcceptanceRoute`, `registerCommsContactAgentRoute`),
and some route-family modules export several sibling registration functions
(`auth.ts`, `threads.ts`). The functions still have explicit inputs and are
discoverable through `register-api-routes.ts`; the difference does not alter
wire behavior or dependency ownership.

**Recommendation:** do not mass-rename these functions. For new work, use
`register<Domain>Routes` when a module owns a route family and name a
single-route registration function after its endpoint only when composition
requires that split. Record any naming rule alongside route-module guidance
if the team finds the choice is causing search or ownership errors.

**Priority:** low; naming consistency can be improved opportunistically during
route moves. It is not a refactor requirement.

## Historical findings rechecked

The 2026-09-05 review was used only as a lead list. These related findings were
verified as fixed or still true:

| Prior finding | Current check |
| --- | --- |
| 5.1 request parsing styles | `parseInput` is common, but direct `safeParse` remains in projects and the Remember callback; raw casts remain for route params, with the single-UUID exception documented in `docs/architecture.md`. This review treats only the named callback bypass as a contract finding and does not repeat the earlier broad mechanical count. |
| 6.1 escaped error envelope | Fixed: `registerApiErrorHandler` and not-found handler now provide the API envelope (`lib/error-handler.ts:35-108`). |
| 6.3 string errors | The former designer finding is not re-audited here. String-valued errors still occur in `agent-memories.ts:189-204`; that is the current machine-route inconsistency above. |
| 6.6 shared records | Approvals use a shared schema (`contracts/approvals.ts`, `@nessie/schemas/approval-records.ts`); message and attachment DTOs still have client-core/admin handwritten counterparts. |
| 6.7 contracts barrel | Fixed: route families import domain contract files directly; this survey found no use of the removed central barrel. |

## Survey limits

The audit read the composition root and its registration list, API helpers and
error handler, the HTTP/MCP/realtime adapter implementations, relevant
architecture guardrails, and representative implementations for auth,
teams/projects, messages/runs, connectors, mail/files, administration, and
recent model/agent-memory domains. It compared representative request,
response and client record types, including the concrete attachment mismatch.
It did not inspect every handler, query every consumer of every contract, run
code-generation or package tests, or audit service authorization/business
logic beyond what was necessary to understand transport boundaries. No servers,
builds or package tests were run because this task is prose-only.

## Route validation and domain-error follow-up

I scanned all 340 TypeScript route files for request casts, direct Zod parsing,
error-message comparisons, and route/service error types, then traced the
examples below through the service and global handler. Counts are discovery
leads only; the findings are based on traced behavior. A direct `safeParse` is
not automatically a defect: for example, the board-source provider route maps
an unknown provider to its deliberate 404 instead of the generic validation
400, and its OAuth callback has provider-specific HTML behavior.

### P1 — Response-contract failures are converted into client validation errors

`registerApiErrorHandler` maps every escaping `ZodError` to HTTP 400 and
`VALIDATION_ERROR` (`api/src/lib/error-handler.ts:42-50`). That includes
response serialization: `GET /api/agents` parses service-produced records with
`AgentRecordSchema.array().parse(...)` (`api/src/routes/agent-index.ts:39,49`),
and `GET /api/alerts` similarly parses the projected server read model
(`api/src/routes/alerts.ts:72`). If one of those server values violates its
response schema, the caller did not send the invalid value; the client instead
receives a 400 and the server contract defect is not logged by the generic
500 path.

**Canonical pattern:** parse request data through `parseInput`, which returns a
400 at the call site. Treat response-schema failures as server contract
failures: log them with route context and return the safe generic 500 envelope.
Do not classify errors only by `instanceof ZodError`, because the same schema
library validates both directions.

**Benefit:** a malformed client request still gets a useful 400, while a
producer/schema regression becomes visible as a server fault and cannot be
misattributed to the caller.

**Priority:** high; this crosses the global HTTP error boundary.

**Acceptance checklist (unchecked):**

- [ ] Separate request-validation failures from response-contract failures in
  the shared route/error path.
- [ ] Add focused handler checks showing invalid request input is 400 and an
  invalid server response is logged and returned as safe 500.
- [ ] Exercise representative DTO response parsing in API route tests without
  changing the public error envelope.

### P2 — Two membership-write routes use unchecked body casts and repeat their own validation

`POST /api/projects/:projectId/members` and
`POST /api/teams/:teamId/members` cast `request.body` to
`{ userId?: string; role?: string }` and then check only that `userId` is
truthy before resolving `role` (`api/src/routes/projects.ts:307-326`,
`api/src/routes/teams.ts:284-306`). Both paths proceed to a Prisma membership
lookup/write. A JSON value such as `{ "userId": 123, "role": "member" }`
passes the truthiness check despite the cast; Prisma's runtime input validation
can then escape as an unclassified error and reach the global 500 branch. The
current route code also duplicates the role and required-user checks, so a
future request-field change can make the adjacent team and project doors answer
differently.

This is separate from the documented exception for a cast of one UUID-shaped
path id. The project and team route body casts are never within that exception;
`docs/architecture.md:53-57` says raw body casts are not acceptable. Query casts
such as `teams.ts:199` and `agent-mailbox.ts:133` are also not covered by the
single-path-id exception, though their local defaults may be deliberate.

**Canonical pattern:** define a strict shared `AddMemberBodySchema` for the
common `userId` and role fields, parse it with `parseInput`, and keep
project/team-specific membership and SSO rules in their respective services.
Use explicit query schemas where query type or default semantics affect the
operation. Keep a raw params cast only for the allowed one-ID UUID case.

**Benefit:** malformed JSON is rejected with a predictable 400 before a DB
call, and equivalent member-add doors share field-level validation without
sharing authorization or membership policy.

**Priority:** medium. The current role checks work for normal string inputs;
the defect is the unchecked structural boundary and duplicated validation.

**Acceptance checklist (unchecked):**

- [ ] Add the shared member-add body schema and use it in project and team
  membership routes.
- [ ] Add focused route checks for missing, non-string and malformed `userId`,
  invalid `role`, and valid add behavior on both surfaces.
- [ ] Inventory remaining raw body/query casts in changed families; preserve
  only the documented single-UUID path cast exception.

### P2 — UOA authorization failures cross package boundaries as message strings

`resolveLiveEntitlementDecision` in `packages/runtime/src/uoa-live-entitlements.ts`
throws bare `Error` objects whose messages are `UOA_AUTHORIZATION_UNAVAILABLE`
or `UOA_AUTHORIZATION_DENIED` (`:315-316`). API handlers then recover the
meaning by comparing `error.message`: this appears in disclosure, trigger-read,
customer-comms endpoint-agent and board-source route mappers, and in
`services/agent-card-response.ts` (`knowledge-body-disclosure.ts:28-32`,
`trigger-reads.ts:18-19`, `customer-comms-endpoint-agents.ts:34-38`,
`board-sources/sources.ts:356-357`, `agent-card-response.ts:323-327`). The
branches intentionally choose endpoint-specific status and public wording,
including concealed 404/409 outcomes for denied access; that mapping should
remain local to each surface.

The inconsistent part is the shared failure crossing layers as ordinary
prose. A message edit or a wrapper that changes the error text stops matching;
the result then falls through as an unknown error, commonly a 500 instead of
the intended unavailable/refused response. The same raw string is already
compared in multiple modules, while `PreparedUoaReadExpired`, adjacent in the
disclosure and comms handlers, is represented by a typed class.

**Canonical pattern:** expose a typed UOA entitlement failure from the shared
runtime boundary, with a stable discriminator for `unavailable` and `denied`.
Let each REST surface keep its own status, concealment and localized message
mapping. This does not require choosing exceptions over result unions for
unrelated domain operations.

**Benefit:** refactoring message text cannot silently change authorization
control flow; each API surface still owns the correct public refusal behavior.

**Priority:** medium because an authority outage can currently take a generic
unknown-error path if the sentinel text drifts.

**Acceptance checklist (unchecked):**

- [ ] Replace shared UOA authorization sentinel strings with a typed failure
  contract at the runtime boundary.
- [ ] Update each consumer mapper to branch on the typed discriminator while
  preserving its existing status and concealment choice.
- [ ] Add focused coverage that denied and unavailable decisions retain their
  intended response from each changed route family.

### Domain-error conventions and global exceptions: deliberate differences, not one rule to erase

The traced code uses several sensible domain patterns. Runs return a
discriminated result union (`services/runs.ts:159-169,249-257`) and
`routes/runs.ts` exhaustively maps each result to HTTP status. Temporary
capabilities throw `CapabilityError` with a stable code, and the route maps
scope errors to 400 and hidden/missing resources to 404
(`services/capabilities.ts:24-30`; `routes/capabilities.ts:47-61`). Other
service families use typed error classes with `status`/`code`, and some
single-route operations have a status-bearing class such as
`InvitationAlertDisplayError`. These forms express different transaction and
workflow needs; a migration should preserve those domain choices and improve
only a family where the boundary is unclear or duplicated.

`InvitationAlertDisplayError` is deliberately recognized in the global
handler (`lib/error-handler.ts:37-40`) because the alert read calls its service
without a route-local catch (`routes/alerts.ts:66`). It is a valid narrow
exception, as are the handler's global unknown-error, Fastify client-error and
selected Prisma normalization branches (`error-handler.ts:74-98`). Keep the
global handler for transport-wide normalization or an explicitly owned
single-surface exception; do not move arbitrary business mapping into it.

The broad variation in result unions, error classes and status/code objects
was already recorded as an open design question in the 2026-09-05 review
(finding 4.10). This pass does not recommend standardizing all of them. The
UOA message-string failure above and the Zod request/response conflation are
actionable because their current boundary behavior is demonstrably fragile or
misclassified.
