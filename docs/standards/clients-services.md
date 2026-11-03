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
| `CommsEndpointServicesSchema` | `GET /api/comms/endpoints/:id/services`: rows with `authorized`, `todayCount`, `lastFailure` |
| `APPROVAL_ACTIONS.clientsServiceRun` | `clients.service.run`; Approve starts the service run |

## Writer, routes and authority

To be written with `setCommsEndpointService` and
`api/src/routes/customer-comms-endpoint-services.ts`.

## The customer run

To be written with `clients_services` and `clients_service_request`.

## The service run

To be written with `clients-service-setup.ts` and `clients_service_result`.

## Admin surface

To be written with `ChannelServicesSection.tsx`.

## Verification

`pnpm exec turbo run test:clients-services` with `DATABASE_URL` exported
([focused gates](../testing/focused-gates.md#mail-and-clients)).
