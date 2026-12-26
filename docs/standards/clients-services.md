# Customer Services

**Scope:** Channel-defined services (`clients.reply` proposes typed request; confined `clients.service` run executes one capability under saved manager authority without reading conversation). Contracts: `packages/schemas/src/customer-comms-services.ts`; writer/reads: `@nessie/team-admin` `comms-endpoint-services.ts`, `comms-endpoint-service-records.ts`.
**Gate:** `DATABASE_URL=… pnpm exec turbo run test:clients-services` (`@nessie/worker`: `test/clients-services-customer.test.ts`, `test/db/clients-service-request.test.ts`, `test/db/clients-service-website-chat.test.ts`; `@nessie/api` privacy test; `@nessie/admin` form rules). Local headless: `test:e2e:clients-services`.

## Invariants

- **Context split:** Customer words and acting tools never share context (`clients.reply` holds no acting tools; `clients.service` never reads conversation).
- **Typed request & address:** Proposal pins `serviceRevision` + `validateServiceInput` values; customer address copied from stream (never text/args).
- **Bounds & authority:** Enforces `limits` per customer/channel; runs only under live manager grant (`automatic`) or Approve (`ask`).
- **Editor safety:** Browsing apps preserves saved account/tools (switching account clears tools); unavailable account keeps connection/tool names without widening grant. Ephemeral `connectorContext` (app key/name/account label) returned only when caller inspects instance via Apps reach/catalogue (no creds/stored copy).

## Data model

Migration `20261103120000_comms_endpoint_services` (`api/prisma/schema.prisma`):
- `CommsEndpointService`: composite FK `(organizationId, teamId, endpointId)`; unique `(endpointId, name)`; `procedure` (≤4,000), `fields`, `capability`, `limits` (JSON, schema-parsed on read), `effect` (`read`|`act`), `identity` (`sender`|`none`), `approval` (`ask`|`automatic`), `grantedByUserId`, `authorizationOrigin`, `revision` (bumps every save), `pausedAt`, `healthReason`.
- `CommsServiceRequest`: composite FKs `(organizationId, teamId, endpointId, serviceId)`, `(organizationId, agentId)`; unique `(conversationId, inboundMessageId, serviceId)`; `serviceRevision`, `conversationId`, `inboundMessageId`, `streamId`, `agentId`, `customerAddress`, `input`, `status`, `approvalRequestId`, `runId`, `result`, `failureReason`, `resultNoteId`, `replyKickoffMessageId`, `settledAt`.
- **Statuses:** `proposed` → `awaiting_approval` (`ask`) → `running` → `done` | `not_possible` | `needs_person` | `failed` | `expired`.
- **Activity:** `CommsActivityKind.service_request` (`CommsServiceRequestActivityDetailSchema`: ids + status only, never values).

## Shared contract

| Symbol (`customer-comms-services.ts`) | Contract |
| --- | --- |
| `CLIENTS_SERVICE_PURPOSE` | `clients.service` (`DRAINS_ALONE_PURPOSES`, `@nessie/db`). |
| `CLIENTS_SERVICES_TOOL_ID`, `CLIENTS_SERVICE_REQUEST_TOOL_ID` | Customer tools (`clients_services`, `clients_service_request`). |
| `CLIENTS_SERVICE_RESULT_TOOL_ID` | Sole service output (`clients_service_result`, `conversation` category). |
| `CLIENTS_SERVICE_CONFIGURE_TOOL_ID` | `clients_service_configure` (PA/Designer, `channels`, `personalAssistantOnly`, `requiresLiveRequester`). |
| `CommsServiceFieldsSchema` | `date`, `time` (`HH:MM`), `integer`, `enum`, `text` (`maxLength` ≤200). |
| `CommsServiceCapabilitySchema` | `team_browser` (≤10 exact `https://` origins); `connector` (instance + tools); `calendar` (account, calendar, `freebusy`/`create`). |
| `CommsServiceLimitsSchema` | `perCustomerPerDay` 5 (cap 20); `perEndpointPerHour` 20 (cap 100). |
| `validateServiceInput(fields, input)` | Structural check + normalization. |
| `ClientsServiceRequestInputSchema`, `CommsServiceResultSchema` | Request args; `done`/`not_possible`/`needs_person`, summary ≤500, ref ≤120. |
| `CLIENTS_SERVICE_START_JOB`, `ClientsServiceStartJobSchema` | `clients-service-start`: `requestId`, `startedBy` (`grant`\|`approval`), `approverUserId` iff `approval`. |
| `CommsEndpointServiceInputSchema` / `Pause` / `Remove` / `Services` | `approval` defaults `act`→`ask`, `read`→`automatic`; Remove `{ remove: true }`. |
| `APPROVAL_ACTIONS.clientsServiceRun` | `clients.service.run`. |

## Writer, routes and authority

| Route | Writer |
| --- | --- |
| `GET /api/v1/comms/endpoints/:id/services` | `listCommsEndpointServices` (`authorized`, `originsWithoutTeamSignIn`, `todayCount`, `lastFailure`). |
| `PUT /api/v1/comms/endpoints/:id/services/:serviceId` | `setCommsEndpointService` (create/replace, re-authorizes, bumps `revision`, clears `healthReason`). |
| `PUT /api/v1/comms/endpoints/:id/services/:serviceId/pause` | `setCommsEndpointServicePaused` (`{ paused }`; resume clears `healthReason`). |
| `DELETE /api/v1/comms/endpoints/:id/services/:serviceId` | `deleteCommsEndpointService` (`{ remove: true }`). |

- **Who:** `findCommsServiceEndpoint` — selected team + live `manager` or org owner/admin (`isAdminActor`, `resolveLiveActingMember`); else `404`.
- **Automatic grant:** Only `manager` saves `automatic` (`AUTOMATIC_NEEDS_MANAGER`; owners/admins save `ask`). `captureCommsSourceAuthority` stores saver. `prepareCommsServiceGrantAuthority` prepares pre-lock and checks in tx: saver, pinned rev, connected channel, live member, manager (or owner/admin for `ask`).
- **Refusals (`409`):** `SERVICES_UNAVAILABLE`, `SENDER_ON_WEBSITE`, `NO_TEAM_BROWSER` (`resolveConnectionForRun` with no requester), `CAPABILITY_UNAVAILABLE`, `NAME_TAKEN`, `SERVICE_LIMIT` (20/channel), `OPEN_REQUESTS` (cannot delete while `proposed`/`awaiting_approval`/`running`).
- **Audit & tool:** `clients.service.configured` (ids/change/rev/effect/approval/kind only). `clients_service_configure`: lists channels without `endpointId`; else `read`/`save`/`pause`/`resume`/`delete`. `originsWithoutTeamSignIn` lists origins without shared team browser sign-in.

## The customer run

- **Offer:** `clients_services` & `clients_service_request` in `CLIENTS_TOOL_IDS` (`builtin-clients-tools.ts`, `clients-service-request.ts`, `clients-tool-dispatch.ts`). `clients-service-offer.ts` lists unpaused parseable services (`identity: none` only on web). Kickoff (`renderServiceLines`) omits `procedure`. Website chat (`WEBSITE_CHAT_RUN_TOOL_IDS`) withholds `WEBSITE_CHAT_SERVICE_TOOL_IDS` unless `websiteChatOffersServices` matches; `sender` refused on `web`.
- **Proposal tx (`lockCommsConversation`: endpoint → stream → conv):** Needs current `clients_read` replyToken; validates `validateServiceInput`; copies `customerAddress`. Checks `(conv, inbound, service)` (`alreadyRequested`), `prepareCommsServiceGrantAuthority`, service rev, token rev/fence, latest unanswered inbound, unassigned, 24h `perCustomerPerDay` & 1h `perEndpointPerHour`. Writes request thread (`ensureCommsServiceRequestThread`, `metadata.clientsServiceRequestId`), row, rev/fence bump, `service_request` activity (`appendCommsServiceActivity`). Post-commit audit: `clients.service.requested`.
- **Dispatch:** `automatic` writes `proposed` + `CLIENTS_SERVICE_START_JOB` (`startedBy: 'grant'`, key `clients-service-start:<requestId>`). `ask` writes `awaiting_approval` inside `createApprovalRequestOnce` (`clients.service.run`, TTL min(30m, Meta window left)); `postApprovalCards` posts to request thread + managers'/grantor's PA DM (roster-gated on UOA).
- **Refusals:** `CLIENTS_SERVICE_NOT_THIS_RUN`, `CLIENTS_SERVICE_UNKNOWN`, `CLIENTS_SERVICE_CHANGED`, `CLIENTS_SERVICE_PERSON_HANDLING`, `CLIENTS_SERVICE_UNAVAILABLE`, `CLIENTS_SERVICE_CUSTOMER_LIMIT`, `CLIENTS_SERVICE_CHANNEL_LIMIT`, approval ceiling.

## The service run

- **Start (`startClientsServiceRequest`, `clients-service-start.ts`):** Under conv locks checks waiting state, pinned rev, unpaused, agent on channel. `grant`: `automatic` + `prepareCommsServiceGrantAuthority` (failure pauses `healthReason: grantor_lost_channel`, ends `failed`/`authority`, 1 `comms.attention.alert` `service_paused` keyed by pause time; re-save clears). `approval`: row `approved` by live `approverUserId`. `calendar`: acting person owns account (`connectionId` pinned pre-open).
- **Launch:** `clients.service` run in request thread (`clients-service-prompt.ts`: procedure, JSON values, sender iff `identity: sender`, capability, contract — never customer msg; `effectiveUserId` = grantor/approver; `actionContext.clientsServiceRequestId`) → `running`.
- **Confinement (`clients-service-setup.ts`, `clientsServiceRunHolds`):** `tool_catalog`, `system_tool_feedback`, `clients_service_result`, plus capability only: `team_browser` (`browser_open`/`control`/`observe`/`act`/`tabs`/`close`; no login/secret/download/Kelpie), `connector` (named instance/tools), `calendar` (`calendar_freebusy` + `calendar_event_create` if `create`). No machine/recall/auto-continuation/parked approval; never widens policy.
- **Effort advice:** `CLIENTS_SERVICE_RUN_TARGETS` (40 calls / 10m) is advice only; ending while `running` settles `failed`/`no_result` (legacy: `budget`).
- **Per-call (`runToolConfinement` → `clientsServiceRunRefusal`, `clients_service_confined`):** Checks `running` + bound run (edited/paused → `failed`/`revision` + handover); capability tools only; browser `session: "team"` + exact origins (off-origin → `failed`/`off_origin`; write gate refuses via `clientsServiceBrowserRefusal` in `act-approval-gate.ts`); calendar named calendar only, no attendees/conference link, owner only.

### Result, reply

- `clients_service_result` settles once conditionally: `done`/`not_possible` writes internal note + `comms.agent.wake` (`serviceRequestId`, key `clients-service-result:<id>`); `needs_person` hands over. Targets newest customer msg, stamps `replyKickoffMessageId` once. `prepareCommsServiceReplyAuthority` waives second Send only on first run of that kickoff (settled, rev/unpaused, grant/approval valid, unassigned/unpaused; limits + disclosure apply).
- **Approval effect:** Approve enqueues `startedBy: 'approval'` (`approval-effects.ts`). Cancel (`approval-effect-delivery.ts`) / expiry (`approvals.ts`) call `settleCommsServiceApprovalDeclined` → `expired` (`cancelled`/`expired`) + handover.
- **Handover & audit:** Non-reply ends call `handOverCommsConversationInTransaction` (`commsServiceHandoverReason`). Settlements log `service_request` activity + `clients.service.settled` (ids/status/reason only).

## Admin surface

- `ChannelServicesSection.tsx` on `ChannelDetail.tsx` & `WebsiteChatPage.tsx` (`CommsEndpoint.canManageAgents`). `Switch` calls `PUT …/pause`; `authorized: false` shows "Run it on my authority"; `originsWithoutTeamSignIn` links `useTeamBrowserSignInDoorway` (`/channels/:id/tools/browser?session=team`).
- `ServiceDialog.tsx` (`ServiceFieldsEditor.tsx`, `ServiceCapabilityEditor.tsx` via `GET /api/v1/integrations/apps` + `/:slug`, `Disclosure` limits, `useAutosave`, `SaveStatus`, `service-draft.ts`). Website disables `sender`.
- **Inbox & Tools:** `GET /api/v1/comms/conversations/:id/service-requests` (`conversation-service-requests.ts`, `CommsConversationServiceRequestsSchema` — no field values); `CommsServiceRequestLines` links `/comms/accounts/:id/activity?thread=…`. Access → Tools locks `clients_services` & `clients_service_request` ("Granted by the channel").

## MCP

| Scope | Tool | What it does |
| --- | --- | --- |
| `clients_read` | `nessie_clients_service_channels_list` | Channels whose services caller can manage. |
| `clients_read` | `nessie_clients_service_list` | Definitions, revisions, limits, health. |
| `clients_write` | `nessie_clients_service_save` | Create/update using stable service UUID. |
| `clients_write` | `nessie_clients_service_pause` | Pause/resume preserving history. |
| `clients_write` | `nessie_clients_service_delete` | Delete (`remove: true`) once requests closed. |
| `clients_read` | `nessie_clients_service_requests_list` | Request outcomes + activity links (no field values). |
