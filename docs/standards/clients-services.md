# Customer services — a customer's message drives real work

A channel manager defines **services** on a Clients channel ("Book a table",
"Check an order"). The confined `clients.reply` run may only *propose* a typed
request for one; a separate `clients.service` run carries it out with the one
capability the service names, under the manager's saved authority, and never
sees the conversation. The design, its threat model and the decisions are in
[the completed plan](../done/2026-11-03-customer-services.md); this file is the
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

In the channel's service editor, browsing connected apps preserves the saved
account and selected tools. Choosing a different account explicitly clears its
tool selection. A matching live app exposes the saved account label and checked
tools; an unavailable account keeps the current connection and its saved tool
names visible without inventing a label or widening the grant. The existing
service record read includes optional ephemeral `connectorContext` (app key,
app name and canonical account label) only when the caller can inspect the
named instance through Apps' selected-team reach and catalogue visibility.
No credentials or copied durable account metadata are returned. While another
app loads, its predecessor's accounts/tools are not offered as its own.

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
| `CommsEndpointServiceInputSchema` | `PUT /api/v1/comms/endpoints/:id/services/:serviceId` body; `approval` defaults from `effect` (`act` → `ask`, `read` → `automatic`) |
| `CommsEndpointServicePauseInputSchema` | `PUT /api/v1/comms/endpoints/:id/services/:serviceId/pause` body |
| `CommsEndpointServiceRemoveInputSchema` | `DELETE /api/v1/comms/endpoints/:id/services/:serviceId` body, `{ remove: true }` |
| `CommsEndpointServicesSchema` | `GET /api/v1/comms/endpoints/:id/services`: rows with `authorized`, `originsWithoutTeamSignIn`, `todayCount`, `lastFailure` |
| `APPROVAL_ACTIONS.clientsServiceRun` | `clients.service.run`; Approve starts the service run |

## Writer, routes and authority

One writer, `@nessie/team-admin` `comms-endpoint-services.ts`, called alike by
the routes and by the PA/Designer tool `clients_service_configure`; reads live
beside it in `comms-endpoint-service-records.ts`.

| Route | Writer |
| --- | --- |
| `GET /api/v1/comms/endpoints/:id/services` | `listCommsEndpointServices` |
| `PUT /api/v1/comms/endpoints/:id/services/:serviceId` | `setCommsEndpointService` (create with this id, or replace) |
| `PUT /api/v1/comms/endpoints/:id/services/:serviceId/pause` | `setCommsEndpointServicePaused` (`{ paused }`) |
| `DELETE /api/v1/comms/endpoints/:id/services/:serviceId` | `deleteCommsEndpointService` (`{ remove: true }`) |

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

The `clients.reply` run proposes; it never carries a request out.

- **Tools.** `clients_services` and `clients_service_request` are `clients`
  builtins (`packages/runtime/src/builtin-clients-tools.ts`, in
  `CLIENTS_TOOL_IDS`), so a customer's wake holds them through
  `clientsReplyRunHolds` with no new rule and an agent without a channel is
  offered neither. Handlers: `worker/src/run/pa-tools/clients-service-request.ts`,
  dispatched from `clients-tool-dispatch.ts`.
- **What is on offer** is decided by one reader,
  `worker/src/control/clients-service-offer.ts`: the conversation's channel's
  services that are not paused and whose stored fields parse, and on a
  website chat only `identity: none`. The kickoff (`renderServiceLines` in
  `clients-reply-kickoff.ts`) names them and whether a person approves;
  `clients_services` adds the serviceId, effect and exact field names. Neither
  ever shows the procedure — it is the service run's instructions.
- **Website chat.** `WEBSITE_CHAT_RUN_TOOL_IDS` admits the two, and run setup
  withholds them (`WEBSITE_CHAT_SERVICE_TOOL_IDS`) unless
  `websiteChatOffersServices` finds an `identity: none` service on the
  widget's channel. `clients_service_request` refuses a `sender` service on a
  `web` channel as unknown, whatever was offered. The built-in Support
  agent's template leaves both on.
- **A proposal** needs the current `clients_read` replyToken on the run's own
  conversation. The values are checked by `validateServiceInput` against the
  service's fields; a refusal names each field and what is wrong. The
  customer's address is the stream's `customerAddress`, never an argument.
- **Under the conversation's locks** (`lockCommsConversation`: endpoint,
  stream, conversation) in one transaction: an existing request for the same
  `(conversation, inbound message, service)` is handed back instead
  (`alreadyRequested`); the saver's standing grant at the pinned revision
  (`prepareCommsServiceGrantAuthority`, prepared before the locks and checked
  under them) — without it nothing is written and nothing starts; the
  service's revision, the token's revision and send
  fence, the latest unanswered inbound message and "no person handling it"
  are re-checked; the limits are counted — this service's requests for this
  customer address in the last 24 hours against `perCustomerPerDay`, and this
  service's requests in the last hour against `perEndpointPerHour`; then the
  request's thread, the `CommsServiceRequest`, the revision and send-fence
  advance (the read token is spent, as `clients_ask` spends it) and one
  `service_request` activity (`appendCommsServiceActivity`) are written. The `clients.service.requested`
  audit entry (ids and status, never values) follows the commit, as an
  approval's does, so the chain's lock never nests inside the conversation's.
- **The request's thread** is made with every request by
  `ensureCommsServiceRequestThread` (`@nessie/team-admin`), titled by service
  and customer and found by `metadata.clientsServiceRequestId`; the approval
  card goes there and the service run starts there, so there is never a
  second one.
- **`automatic`** writes the request `proposed` and enqueues
  `CLIENTS_SERVICE_START_JOB` (`startedBy: 'grant'`, idempotency key
  `clients-service-start:<requestId>`) in the same transaction. The tool tells
  the agent to end quietly and wait.
- **`ask`** writes it `awaiting_approval`, its `approvalRequestId` already
  set, inside the transaction of its `clients.service.run` approval
  (`createApprovalRequestOnce` with a pre-named `id` and the writer as
  `prepare`, locked per customer message and service, 30 minutes or the Meta
  reply window left, whichever is shorter). The approval context carries the
  request id, service, revision, channel, conversation, customer address,
  values and thread. The card goes into the request's thread and into the
  Personal Assistant conversation of every channel manager and the service's
  grantor who is in the team (`postApprovalCards`); on a UOA-bound team the
  copies need the run actor's roster read, and without it only the thread's
  card is posted — the approval alert still reaches every manager. The tool
  tells the agent to read again and send one short reply saying it will come
  back.
- **Refusals by name:** `CLIENTS_SERVICE_NOT_THIS_RUN`,
  `CLIENTS_SERVICE_UNKNOWN`, `CLIENTS_SERVICE_CHANGED`,
  `CLIENTS_SERVICE_PERSON_HANDLING`, `CLIENTS_SERVICE_UNAVAILABLE`, `CLIENTS_SERVICE_CUSTOMER_LIMIT`,
  `CLIENTS_SERVICE_CHANNEL_LIMIT`, and the approval ceiling's own sentence.

## The service run

**Start.** `CLIENTS_SERVICE_START_JOB` is handled by
`startClientsServiceRequest` (`worker/src/control/clients-service-start.ts`).
Under the conversation's locks the request must still be waiting (`proposed`
for a `grant` start, `awaiting_approval` for an `approval` start), its service
at the pinned revision and not paused, the agent still on the channel, and the
person it acts for still standing behind it:

- `grant`: only an `automatic` service; its grant must still stand
  (`prepareCommsServiceGrantAuthority`, the writer's predicate, pinned to the
  request's revision): the saver still the channel's `manager`, the channel
  connected. Losing it pauses the service (`healthReason: grantor_lost_channel`) and
  ends the request `failed` / `authority`. The pause claims its transition by
  a conditional update and queues one `comms.attention.alert`
  (`service_paused`) for the channel's managers, keyed by the pause's
  timestamp, so each self-pause rings once
  ([capability health](capability-health-alerts.md)). Recovery is explicit: a
  manager saving the service again clears the health pause
  (`setCommsEndpointService`), and the bell row stops showing with it.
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

**Effort is advice, never a bound.** The kickoff says a request like this
usually takes under 40 tool calls and 10 minutes
(`CLIENTS_SERVICE_RUN_TARGETS`) and that the run should finish it properly.
Neither number refuses a call, aborts inference or settles the request; the
run's calls and usage are metered like any run's. A run that stalls is ended by
the ordinary idle limit, and a person can Stop it. A request still `running`
when its run ends settles `failed` / `no_result` and goes to a person. Rows
written before this carry `failureReason` `budget`.

**Per call** (`runToolConfinement` → `clientsServiceRunRefusal`, reason
`clients_service_confined`), every refusal structural:

- the request must be `running` and bound to this run; an edited or paused
  service ends it `failed` / `revision` and hands over;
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

Calendar credentials are pinned through `connectionId` to the service's
configured account before they are opened. Free/busy queries that service's
named calendar. A missing account or scope fails the service; it never opens
a new connection or permission card from the confined run.

## Admin surface

- **Home.** `admin/src/components/features/comms/services/ChannelServicesSection.tsx`
  is one component with two hosts: the channel page
  (`admin/src/pages/comms/ChannelDetail.tsx`, email, SMS, Facebook and
  Instagram) and the website chat's page (`WebsiteChatPage.tsx`). It shows
  only to a viewer with `CommsEndpoint.canManageAgents` (a channel manager, or
  an organisation owner or admin), and says so when the channel has no agent
  yet, since only the channel's agent requests a service.
- **A row** is one `CommsEndpointServiceRecord`: name, what it does
  (`effect`), whether a person approves (`approval`), who it is for
  (`identity`), what it may use, today's count and the last failure, each
  only when there is one. The `Switch` is pause/resume and saves on press
  (`PUT …/pause`). `authorized: false` offers "Run it on my authority", the
  same save made by the person pressing it. `originsWithoutTeamSignIn` (on the
  record, filled by the writer) draws "The team browser isn't signed in to …
  yet" with a Sign in doorway: the person's own conversation with themselves,
  Browser on the team session (`useTeamBrowserSignInDoorway`,
  `/channels/:id/tools/browser?session=team`).
- **One form, one dialog shell.** `ServiceDialog.tsx` on the shared `Dialog`:
  name, steps, the customer's details (`ServiceFieldsEditor.tsx`), what it
  may use (`ServiceCapabilityEditor.tsx`: team browser origins; a connected
  app's account and tools from `GET /api/v1/integrations/apps` and `/api/v1/integrations/apps/:slug`; one of
  the person's Google accounts and a calendar), what it does, who it is for,
  approval, and the limits behind a `Disclosure`. Adding has an Add button;
  editing saves each valid change through `useAutosave` with one
  `SaveStatus`, and every save is a new revision. Approval follows `effect`
  (`act` → ask, `read` → automatic) until the person sets it; a viewer
  without the channel's manager grant (an organisation owner or admin) starts
  at ask and cannot turn it off, since the writer refuses `automatic` from
  them (`AUTOMATIC_NEEDS_MANAGER`), and the form says why. On a website
  chat "For the customer writing" is disabled, because visitors are
  anonymous. The form's rules are `service-draft.ts`; the shared input schema
  is still checked before anything is sent.
- **Inbox doorway.** `GET /api/v1/comms/conversations/:id/service-requests`
  (`api/src/routes/comms/conversation-service-requests.ts`) returns
  `CommsConversationServiceRequestsSchema`: the newest `service_request`
  activity per request, with the service's name, the customer message it
  answers and, once a run carries it out, the run's thread. Whoever may read
  the conversation may read it; field values never leave the request.
  `CommsServiceRequestLines` draws one line per request under that message
  in the timeline, linking to the request's thread in the channel's Agent
  activity (`/comms/accounts/:id/activity?thread=…`), or to the activity room
  before a run has one.
- **Access → Tools.** `clients_services` and `clients_service_request` appear
  under Clients as locked rows with "Granted by the channel"; no policy switch
  moves them.
- **Verification.** `@nessie/admin test:clients-services` (the form's rules),
  `@nessie/api test:clients-services` (the requests read, with
  `DATABASE_URL`), and the headless `test:e2e:clients-services` journey
  (local only, never in CI).
  The conversation-request privacy test checks the exact metadata projection.
  It covers private booking dates both distinct from and shared with activity
  timestamps, so permitted metadata cannot be mistaken for a leaked form value.

## MCP

Paired programs use the same selected-team checks as the Services section.
The service uses existing app, browser and calendar permissions.

| Scope | Tool | What it does |
| --- | --- | --- |
| `clients_read` | `nessie_clients_service_channels_list` | Finds channels whose services you can manage. |
| `clients_read` | `nessie_clients_service_list` | Reads a channel’s definitions, revisions, limits and health. |
| `clients_write` | `nessie_clients_service_save` | Creates or updates a definition using a stable service UUID. |
| `clients_write` | `nessie_clients_service_pause` | Pauses or resumes a service and preserves its history. |
| `clients_write` | `nessie_clients_service_delete` | Removes a service with `remove: true` once its requests are closed. |
| `clients_read` | `nessie_clients_service_requests_list` | Reads a conversation’s request outcomes and links to agent activity. Customer field values stay private. |

## Verification

`pnpm exec turbo run test:clients-services` with `DATABASE_URL` exported
([focused gates](../testing/focused-gates.md#mail-and-clients)). In
`@nessie/worker`: `test/clients-services-customer.test.ts` (tool sets and
kickoff) and `test/db/clients-service-request.test.ts` /
`test/db/clients-service-website-chat.test.ts` (refusals, limits, the one
proposal per message, the start job, approval placement, website chat).

The conversation-request privacy fixture uses fixed activity timestamps. Its
distinct private date also receives an explicit value-absence assertion; both
scenarios check the exact public fields without depending on today's date.
