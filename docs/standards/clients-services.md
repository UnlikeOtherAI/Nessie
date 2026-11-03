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

**Start.** `CLIENTS_SERVICE_START_JOB` is handled by
`startClientsServiceRequest` (`worker/src/control/clients-service-start.ts`).
Under the conversation's locks the request must still be waiting (`proposed`
for a `grant` start, `awaiting_approval` for an `approval` start), its service
at the pinned revision and not paused, the agent still on the channel, and the
person it acts for still standing behind it:

- `grant`: only an `automatic` service; the saved grantor must still manage
  the channel — a `manager` grant on it or the organisation owner/admin role,
  read through their saved authority (`prepareCommsServiceGrantAuthority`).
  Losing it pauses the service (`healthReason: grantor_lost_channel`) and
  ends the request `failed` / `authority`.
- `approval`: the request's approval row must be `approved`, by the job's
  `approverUserId`, who is still an active member.
- `calendar`: the person it acts for must own the named connected account.

Then the request's own thread in the endpoint's activity room, found by
`Thread.metadata.clientsServiceRequestId` (`ensureCommsServiceRequestThread`
in `@nessie/team-admin`; the request writer posts an `ask` card into the same
thread), a `system` kickoff (`clients-service-prompt.ts`: the procedure, the
validated values as JSON between markers, the observed sender address for an
`identity: sender` service, what the capability reaches, the result
contract — never the customer's message), and one run as the agent with
`effectiveUserId` the grantor or approver, purpose `clients.service` and
`actionContext.clientsServiceRequestId`. The request becomes `running` with a
`service_request` activity. A start that finds the request moved on does
nothing.

**What it holds** (`clients-service-setup.ts`, `clientsServiceRunHolds`):
`tool_catalog`, `system_tool_feedback`, `clients_service_result`, and the
capability's tools — `team_browser`: `browser_open`, `browser_control`,
`browser_observe`, `browser_act`, `browser_tabs`, `browser_close` (never
login, secret, download or Kelpie); `connector`: the named tools of the named
instance, the rest of the run's MCP toolset dropped and refused at dispatch;
`calendar`: `calendar_freebusy`, plus `calendar_event_create` for `create`. No
machine toolset, no recall, no auto-continuation, and never a parked
approval. The service never widens the agent: a tool its own policy does not
grant (the Browser switch, a calendar grant, an explicit-grant connector tool)
stays off.

**Per call** (`runToolConfinement` → `clientsServiceRunRefusal`, reason
`clients_service_confined`), every refusal structural:

- the request must be `running` and bound to this run; an edited or paused
  service ends it `failed` / `revision` and hands over;
- 40 tool calls or 10 minutes (`CLIENTS_SERVICE_RUN_CAPS`) spent refuses every
  call; the run's terminal transition then ends the request `failed` /
  `budget` (or `no_result` when it never reported);
- a tool outside the capability is refused by name;
- browser: only `session: "team"`; navigation (`browser_open`, `navigate`,
  `tab.goto`, `tabs.new`) only to a named origin; a live page found on another
  origin ends the request `failed` / `off_origin`; the cross-origin write gate
  and an unreadable gate are refusals, never approvals
  (`clientsServiceBrowserRefusal` in `act-approval-gate.ts`);
- calendar: the named calendar only, no attendees, no conference link, and
  only for the account's owner.

**Result, reply.** `clients_service_result` (`conversation` category, so a
customer's wake never holds it; every other run withholds it) settles the
request once by a conditional update. `done` / `not_possible`: an internal
note authored by the agent and one `comms.agent.wake` with `serviceRequestId`
(key `clients-service-result:<id>`). `needs_person`: a hand-over instead. The
wake targets the conversation's newest customer message even if the agent
already told the customer to wait, stamps `replyKickoffMessageId` once, and
its kickoff names the service and outcome. That run's reply needs no second
Send on any channel (Decision 1): `prepareCommsServiceReplyAuthority` releases
only the first run of that kickoff, while the request is settled with its
note, the service at its revision and not paused, the grantor still managing
the channel (or the approval still standing) and the conversation neither
assigned nor paused. Limits and disclosure checks still apply.

**Approval effect.** Approve on a `clients.service.run` card enqueues the start
job with `startedBy: 'approval'` (`api/src/services/approval-effects.ts`);
Cancel (`approval-effect-delivery.ts`) and expiry (`approvals.ts`) end the
request `expired` with `failureReason` `cancelled` / `expired` and hand the
conversation over (`settleCommsServiceApprovalDeclined`).

Every end without a customer reply hands over through
`handOverCommsConversationInTransaction`, the writer `clients_handover` uses,
with a structural note (`commsServiceHandoverReason`). Each settlement writes
one `service_request` activity and one `clients.service.settled` audit entry
with ids, status and reason, never field values.

## Admin surface

To be written with `ChannelServicesSection.tsx`.

## Verification

`pnpm exec turbo run test:clients-services` with `DATABASE_URL` exported
([focused gates](../testing/focused-gates.md#mail-and-clients)).
