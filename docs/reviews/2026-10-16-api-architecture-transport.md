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
