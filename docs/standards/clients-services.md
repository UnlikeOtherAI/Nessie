# Customer services — a customer's message drives real work

A channel manager defines **services** on a Clients channel ("Book a table",
"Check an order"). The confined `clients.reply` run may only *propose* a typed
request for one; a separate `clients.service` run carries it out with the one
capability the service names, under the manager's saved authority, and never
sees the conversation. The design, its threat model and the decisions are in
[the plan](../plans/2026-11-03-customer-services.md); this file is the
contract the code keeps.

## Invariants

- Customer words and acting tools never share one context: the customer run
  holds no acting tool, and the service run reads no conversation.
- A request is data: a service id and field values checked by
  `validateServiceInput` against the service revision it pins. The customer's
  address is copied from the stream, never from text or tool arguments.
- Every request is bounded per customer and per channel (`limits`), and
  nothing runs without a standing grant from someone who still manages the
  channel, or a manager's Approve.

## Data model

`api/prisma/schema.prisma`, migration `20261103120000_comms_endpoint_services`:

- `CommsEndpointService` — one channel's service: `name` (unique per
  endpoint), `procedure` (≤ 4 000 characters), `fields`, `capability`,
  `limits` (JSON, parsed by the schemas below on every read), `effect`
  (`read` | `act`), `identity` (`sender` | `none`), `approval` (`ask` |
  `automatic`), `grantedByUserId` + `authorizationOrigin` (the saved
  authorizer), `revision` (bumps on every edit), `pausedAt` + `healthReason`.
  Its endpoint key is composite on `(organizationId, teamId, endpointId)`, so
  a service always belongs to its endpoint's organisation and team.
- `CommsServiceRequest` — one customer's request: pinned `serviceRevision`,
  `conversationId`, `inboundMessageId`, `streamId`, `agentId`,
  `customerAddress`, validated `input`, `status`, `approvalRequestId`,
  `runId`, `result`, `failureReason` (a structural code), `resultNoteId`,
  `replyKickoffMessageId`, `settledAt`. Unique per
  `(conversationId, inboundMessageId, serviceId)`. Its service key is
  composite on `(organizationId, teamId, endpointId, serviceId)` and its agent
  key on `(organizationId, agentId)`.
- Status: `proposed` → `awaiting_approval` (an `ask` service) → `running` →
  `done` | `not_possible` | `needs_person` | `failed` | `expired`.
- `CommsActivityKind.service_request`, with detail
  `CommsServiceRequestActivityDetailSchema` (ids and status, never values).

## Shared contract

`packages/schemas/src/customer-comms-services.ts`:

| Name | What it is |
| --- | --- |
| `CLIENTS_SERVICE_PURPOSE` | `clients.service`; drains alone (`DRAINS_ALONE_PURPOSES`, `@nessie/db`) |
| `CLIENTS_SERVICES_TOOL_ID`, `CLIENTS_SERVICE_REQUEST_TOOL_ID` | the customer run's two tools |
| `CLIENTS_SERVICE_RESULT_TOOL_ID` | the service run's only way to speak |
| `CLIENTS_SERVICE_CONFIGURE_TOOL_ID` | the PA/Designer mirror of the writer |
| `CommsServiceFieldsSchema` | `date` · `time` (`HH:MM`) · `integer` · `enum` (options) · `text` (`maxLength` ≤ 200) |
| `CommsServiceCapabilitySchema` | `team_browser` (exact `https://` origins, ≤ 10) · `connector` (instance + tools) · `calendar` (account, calendar, `freebusy`/`create`) |
| `CommsServiceLimitsSchema` | `perCustomerPerDay` 5 (cap 20), `perEndpointPerHour` 20 (cap 100) |
| `validateServiceInput(fields, input)` | pure, structural check and normalisation of a proposal's values |
| `ClientsServiceRequestInputSchema` | `clients_service_request` arguments |
| `CommsServiceResultSchema` | `done` · `not_possible` · `needs_person`, summary ≤ 500, reference ≤ 120 |
| `CLIENTS_SERVICE_START_JOB`, `ClientsServiceStartJobSchema` | `clients-service-start` job: `requestId`, `startedBy` (`grant` or `approval`), `approverUserId` exactly when approved |
| `CommsEndpointServiceInputSchema` | `PUT /api/comms/endpoints/:id/services/:serviceId` body; `approval` defaults from `effect` (`act` → `ask`, `read` → `automatic`) |
| `CommsEndpointServicePauseInputSchema` | `PUT /api/comms/endpoints/:id/services/:serviceId/pause` body |
| `CommsEndpointServiceRemoveInputSchema` | `DELETE /api/comms/endpoints/:id/services/:serviceId` body, `{ remove: true }` |
| `CommsEndpointServicesSchema` | `GET /api/comms/endpoints/:id/services`: rows with `authorized`, `originsWithoutTeamSignIn`, `todayCount`, `lastFailure` |
| `APPROVAL_ACTIONS.clientsServiceRun` | `clients.service.run`; Approve starts the service run |

## Writer, routes and authority

One writer, `@nessie/team-admin` `comms-endpoint-services.ts`, called alike by
the routes and by the PA/Designer tool `clients_service_configure`; reads live
beside it in `comms-endpoint-service-records.ts`.

| Route | Writer |
| --- | --- |
| `GET /api/comms/endpoints/:id/services` | `listCommsEndpointServices` |
| `PUT /api/comms/endpoints/:id/services/:serviceId` | `setCommsEndpointService` (create with this id, or replace) |
| `PUT /api/comms/endpoints/:id/services/:serviceId/pause` | `setCommsEndpointServicePaused` (`{ paused }`) |
| `DELETE /api/comms/endpoints/:id/services/:serviceId` | `deleteCommsEndpointService` (`{ remove: true }`) |

- **Who.** `findCommsServiceEndpoint`: the channel is in the caller's selected
  team, and the caller holds its `manager` grant or is an organisation owner
  or admin — the caller's live standing (`isAdminActor`,
  `resolveLiveActingMember`), never a local role copy. Anybody else, and any
  channel of another team or organisation, is told it does not exist (404).
- **Automatic needs the grant.** `approval: automatic` runs on its saver's
  standing grant, re-checked at every start as an `auto` reply is
  (`clients-send-gate.ts` rule 1), so only a holder of the `manager` grant may
  save one (`AUTOMATIC_NEEDS_MANAGER`). An owner or admin without the grant
  saves `ask` services; each run is then a manager's Approve. The defaults
  follow `effect` (`act` → `ask`, `read` → `automatic`), so an owner or admin
  saving a `read` service says `approval: ask`.
- **Every save re-authorizes.** `grantedByUserId` and `authorizationOrigin`
  (captured with `captureCommsSourceAuthority`, as `CommsEndpointAgentAccess`
  is) become the saver's, and `revision` increments, so a request pinned to
  the old definition no longer matches. Pause and resume change neither;
  resuming clears a capability-health pause (`healthReason`) too.
- **Refusals** (409 unless noted): `SERVICES_UNAVAILABLE` (a disconnected
  channel, or one no agent can answer); `SENDER_ON_WEBSITE` (a website visitor
  is anonymous); `NO_TEAM_BROWSER` (a `team_browser` service needs an active
  cloud browser connection the team may use — `resolveConnectionForRun` with
  no requester); `CAPABILITY_UNAVAILABLE` (a connector not installed for the
  team or the organisation, a tool it does not offer, or a calendar that is
  not the saver's own Google account in the team); `NAME_TAKEN`;
  `SERVICE_LIMIT` (20 per channel); `OPEN_REQUESTS` (a delete while a request
  is `proposed`, `awaiting_approval` or `running` — its requests would go with
  it, so pause instead).
- **Standing.** `prepareCommsServiceGrantAuthority(prisma, { organizationId,
  serviceId, revision? })` prepares the saver's authority before any lock and
  answers inside the caller's transaction whether the service still stands:
  same saver, same revision when pinned, channel connected, saver a live team
  member, and either the `manager` grant or — for an `ask` service only — owner
  or admin. The list's `authorized` is this answer; request starts use it.
- **No team sign-in yet.** Sign-ins are recorded per browser session, not per
  site, so `originsWithoutTeamSignIn` lists a browser service's origins while
  the team session holds no sign-in its signer shared with the team, and is
  empty otherwise. A save never requires a sign-in.
- **Audit.** Every change writes `clients.service.configured` with the
  service and endpoint ids, the change, revision, effect, approval and
  capability kind — never the name, procedure, fields or origins.
- **`clients_service_configure`** is `personalAssistantOnly` and
  `requiresLiveRequester` (the Designer reaches it through its derived
  identity tools), in the `channels` category rather than `clients`, because
  a customer's wake holds every `clients` builtin. Without `endpointId` it
  lists the channels the person may configure; with it, `read`, `save`,
  `pause`, `resume` and `delete` call the writer above and return the rows.

## The customer run

To be written with `clients_services` and `clients_service_request`.

## The service run

To be written with `clients-service-setup.ts` and `clients_service_result`.

## Admin surface

To be written with `ChannelServicesSection.tsx`.

## Verification

`pnpm exec turbo run test:clients-services` with `DATABASE_URL` exported
([focused gates](../testing/focused-gates.md#mail-and-clients)).
