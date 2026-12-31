# Paired agents — lending an account to an outside program

**Scope:** Nessie as an MCP **server** (`POST /mcp`, `/mcp/oauth/*`, `/mcp/auth/*`) where outside programs act under a human-lent credential (`api/src/mcp/`, `api/src/routes/mcp-agent-{auth,oauth}.ts`). Outbound connectors live at `/api/v1/integrations/mcp/*` ([mcp-connectors](mcp-connectors.md)); setup: [connecting-mcp-clients](../connecting-mcp-clients.md). Another UnlikeOtherAI product calling for its signed-in person pairs nothing: [product delegation](product-delegation.md).
**Gate:** `test:mcp-oauth`, `test:mcp-team-admission`, `test:sub-agent-templates`, `test:agent-mcp-edit`, `test:family-calendar`, `test:e2e:agent-pairing`, `test:e2e:mail-programs`; unit/DB suites in `api/test/mcp-*.test.ts`, `uoa-agent-grant.test.ts`.

## The invariants

- **Credential ≠ identity:** every tool runs as its granting human through the HTTP routes' shared service predicates; scopes only narrow reach, never widen ([personal-assistant-tools](personal-assistant-tools.md)).
- **Live liveness per call:** `verifyAgentAccessCredential` re-checks revocation, expiry, `User.tokenVersion`, org membership, and live role per request. `admitAgentTeam` re-admits the team per call (UOA live answer replaces stored roles for bound teams; local membership for local teams). Both use the API instance's `authorizeUoa` with encrypted custody (missing custody → unavailable; revoked → denied).
- **Publishing is a request, never a grant:** **no `documents_publish` scope** (deliberate). `nessie_doc_publish` opens `knowledge.page.publish` approval pinned by `requiredApproverUserId` to the granting human (since credential resolves as `user`, not `agent`). A credential that also holds `approvals_write` acts for that person and can decide the request it opened: its `requesterId` is the credential, so the self-approval check does not apply.
- **One asker per approval:** CHECK enforces `ApprovalRequest.agentId` XOR `agentAccessCredentialId`. Credential requests set `requesterId` = credential id (never the human, or `resolveApprovalRequest` would block self-approval); pinned by `api/test/mcp-publish-approval.test.ts`.
- **Attribution on context:** verifier sets `agentCredentialId` on `actionContext`; `emitAuditEvent` stamps it on every event.
- **Org pairing switch:** `agents.pairing` rides [scoped-settings](scoped-settings.md) (org → team → person; absent = allowed), checked at **approval** against the exact minted `teamId`. Only org level has a UI (`/admin/security?tab=programs`, locks key when off). Org owners see/revoke all org credentials; personal list stays self-only.

## Platform skill instructions

A paired person with current Admin access in the selected team and platform superuser authority can use the following tools in Approvals. The platform catalogue is installation-wide. Team administration alone does not grant access.

- Read every affected path with `nessie_platform_skill_get` using `approvals_read` and `agents_read`. Use `view: published` to read the paths and Markdown pinned to the live release. Continue a draft with the same revision and digest, or a published page with the release ID and version ID.
- With `approvals_write` and `agents_write`, `nessie_platform_skill_write` saves one existing page with its page and bundle revisions or starts a content check. Saving and checking leave the existing release in place.
- `nessie_platform_skill_publish` requests a private decision with the same write scopes, current revision, digest, prior release ID and latest completed clean check ID. Repeating a request reuses the pending decision. A paired app cannot confirm it or endorse an unavailable check. Only the named, signed-in platform superuser can approve. The server rechecks the grant, team and exact bundle before recording the decision and releasing it together. A changed bundle, lost grant or stale decision cannot publish.
- Treat `awaiting_approval` as pending. Check `privateCardDelivered` and tell the operator if delivery failed. After approval verify the actual live release and first agent use.

## Account access for paired apps

- **Your settings › Security › Nessie MCP** toggle (**Let paired apps use my access**, signed-in session only) lets ordinary device-paired credentials use the person's live permissions in the connected team (off restores original grants next call; revoke ends access).
- OAuth tokens keep issued scopes (including narrower refresh scopes). Resource-bound tokens keep existing grants. Connections with effective `mail_read` reach supported private mailboxes under this setting (rechecking credential, team, setting, mailbox per read).

## Dev and Computers on `POST /mcp`

See [Dev and Computers](paired-agents/dev-and-computers.md) for ticket work, logs, placement, CI,
environments, session history, sharing, leases and the actions that stay with the person.
These sections use the existing coding scopes and the selected team's Dev access.

## Coding conversation permissions

- **T3 sessions, the everyday tools** (`api/src/mcp/tools/t3-sessions.ts`): `nessie_t3_session_{list,get}` and `nessie_t3_computer_list` read; `nessie_t3_session_{start,send,answer,stop}` change. They stand on the live list and signed bridge behind Dev's T3 Sessions ([dev-section](dev-section.md#session-sources)), so they need no `environmentId`, launch grant or agent, and reach exactly the person's own private computers in the selected team.
  - A computer sends its list only while somebody looks. A program asks once, so the call renews the lease and waits (≤12 s, 5 s for the rest once one answered). A silent computer is named with its reason, never left out.
  - `start` uses the person's own active T3 Connect instance for that computer (`verifiedDevEnvironmentMachines`), its admission (`now.sessions`) and the runtime mode they gave it in T3 Code. `coding_sessions_execute` is the consent. `requestId` with the same message makes a repeated start or send idempotent; a lost reply returns `START_UNCONFIRMED`, never a second launch.
  - `answer` answers or dismisses questions and declines approvals. Approving a command and supplying a secret return `PERSON_REQUIRED` with the session's address.
  - Machine-only by decision (2026-12-28): Dev gets no Start T3 session button, because a person starts one in T3 Code itself. Everything else has its page in Dev.
- The generated `nessie_t3_catalog_*` and `nessie_t3_session_rpc_*` tools speak the raw protocol to an enrolled `executorT3Environment` and keep their own grants. They return nothing for a computer that is not enrolled.
- Scopes: `coding_sessions_read` (readable convs/files, Builderella reads, `nessie_dev_model_preferences_get`, issuer/import read/list) and `coding_sessions_execute` (operable work, `nessie_dev_model_preferences_set`, issuer/import request/revoke).
- Defaults: all requested ticked; switching to individual starts empty (Tick all/Clear all). Empty-scope OAuth omits both. Approval cannot add unrequested scopes; refresh cannot widen.
- Consent ≠ original-human continuity, source access, provider custody, or operation authority (each checked canonically per call). Builderella: no stop or confirmation proof.
- 8 retained issuer/import tools return safe review metadata + reconciliation IDs only (no challenges, recipient details, nonces, keys, lease tokens); no approve/verify/local-confirm tool. In-house agents (incl. PA) need exact protected tool grant + live private requester, re-read per call.
- Internal dispatch consumes exact named operation grant + independent read/execute grant from protected `Agent.toolPolicy` under the mutation txn lock (source-held lease checks use unlocked read of same predicate); re-consumed on every dispatch/pull.

## CRM records and fields

See [paired-agents/clients.md](paired-agents/clients.md#crm-records-and-fields).

## Website tools while the person is offline

- Opt-in `website_tools` exposes the Site Agent's 9 native WebMCP page tools as `nessie_site_<page-tool-name>`, plus `nessie_site_tools_describe` (schemas) and `nessie_site_session_list` (active hosted browsers controllable in selected team).
- Requires already-open hosted browser (`browser_open` + explicit grant); grants neither browser nor login; observable-only sessions stay non-controllable; human control lease pauses MCP input; no cookie copy or second browser.
- Per call: public installation id + browser session id; rechecks registration, opt-in, agent access, and browser authority under control lock; attaches owner's selected tab; calls fixed SDK entry point on exact origin.
- No caller JS/selector/CDP/URL/credential. Ambiguous/disconnected writes return unknown (no auto-replay). `page_inspect`/`page_tool_execute` use observed ref+fingerprint. Screenshots chat-only. Host business MCP endpoints remain independent.

## Two ways in, one decision

Both grants record in `AgentAuthorizationRequest` (`grant`) and decide via `decideAgentAuthorization` + `resolveAgentApprovalTenant` (pairing switch, active project+team, SSO identity for document scopes).

### OAuth 2.1 authorization code with PKCE — ChatGPT, Claude, Claude Code

1. **Discovery:** 401 from `POST /mcp` points to `/.well-known/oauth-protected-resource` (also `/mcp`); `/.well-known/oauth-authorization-server` (RFC 8414) advertises `S256` PKCE only + `authorization_response_iss_parameter_supported`.
2. **`POST /mcp/oauth/register`** (RFC 7591): open; redirect URIs must be `https` or loopback `http`. `client_secret_basic`/`client_secret_post` (default) issues + enforces secret. Rate limited (`agentClientRegistrationIp`).
3. **`GET /mcp/oauth/authorize`**: validate client + exact redirect URI before redirecting (unknown → Nessie error page). Valid `response_type=code`, `S256` `code_challenge`, optional `resource` → redirect to `/settings/security?authorize=<request>`.
4. **Consent:** Programs panel shows redirect **host**; Allow/Don't allow redirects back with `code` or `access_denied`, `state`, `iss`.
5. **`POST /mcp/oauth/token`** (form-encoded): `authorization_code` verifies client, redirect URI, PKCE, `resource`, claims code atomically (replay **revokes** produced credential, OAuth 2.1 §4.1.3). `refresh_token` rotates both tokens in one conditional write + live check.
6. **`POST /mcp/oauth/revoke`** (RFC 7009): revokes whole credential from either token.

- Access token `nag1_` (1 h, `accessExpiresAt`) + rotating refresh `nagr1_` (never a bearer). Neither works after `expiresAt`.
- Consent continuation (`admin/src/lib/sign-in-continuation.ts`) preserves only program links across sign-in. Sweep `api-maintenance:expired-agent-authorizations` (hourly) deletes lapsed requests after 1 d, and unused clients after 30 d (credential-producing clients kept for refresh). Client ID Metadata Documents not built.

### Lasting connections

Applies to OAuth clients and device clients requesting `refresh: true` (idle 90 d):

- **Grant, not sign-in:** `issueAgentConnectionGrant` requests one UOA agent connection grant per team (idempotent id from approval+team), sealed as `uoa_assurance_credentials` kind `agent_grant` (`assuranceId` = UOA request id), named by `uoaIdentity`. Admitted only for token exchange + org reads.
- **Sliding use:** each MCP call/refresh calls `readDelegatedCredentialAuthority` (`touch: true`, `grant`), reading live role and sliding `expiresAt` forward only. Extra teams renew independently via `admitAgentTeam`.
- **Replay & revoke:** rotated refresh tokens stored in `agent_refresh_token_retirements` (serialised by row lock; replay within 120 s returns sealed successor `agent.refresh.successor`; later revokes connection + grants via `refresh-replay.ts`). Revoke, RFC 7009, and auth-code replay call `endAgentCredentialGrants`.
- **Fallback:** no UOA grant / no `NESSIE_API_PUBLIC_URL` / non-refresh device → bound to approver's sign-in deadline (`lastsWhileUsed`).

### Replace the selected team’s avatar

- Single-team refreshing OAuth/device consent offers unchecked **Replace the team avatar** (binds team review proof to request, person, local + UOA team). Revoke or expanding to **All my teams** ends the grant.
- **Team** section exposes `nessie_team_avatar_upload` via `nessie_tool_run_write`: standard Base64 `contentBase64` (≤1 MiB PNG/JPEG/WebP), relayed without storage. UOA checks live admission + `teams.manage`, owns image/replay; each call signs one-use proof for exact PUT (no auto-replay). Requires UOA merge `9566327b` (`api.nessie.works`, `https://api.nessie.works/mcp`).
- Checks: `test:mcp-team-admission`, `uoa-agent-grant.test.ts`, `test:e2e:mail-programs`.

### Several teams on one connection

- Removing pre-consent credentials expires pending requests (credential ID retained on expired/completed approvals).
- **All my teams** completes in current team (live UOA access checked per call; mailboxes added per team in Security › Nessie MCP).
- **Selected teams:** each extra team requires an active session there:
  1. `POST /api/v1/integrations/mcp/agent-access/authorization/decide` (`additionalTeams`) holds `pending` + `pendingTeams` + `approvedByUserId`.
  2. Switch team and `POST …/authorization/teams` (or `skip` / `POST …/authorization/cancel`).
  3. `POST …/authorization/finish` mints code → writes `AgentAccessCredentialTeam`. Resume across remounts via `GET …/authorization/in-progress` (10 min window, `authorization-team-steps.ts`).
- During a further team’s review, **Cancel** ends the whole connection request. If the response is lost, the open review offers **Retry cancellation**. It posts only the same request ID to `…/authorization/cancel` on an explicit press. Never continue to add, skip or finish from that state. If the server reports that the request already ended, dismiss the review. The recorded `mail-programs` fixture covers both the mailbox choice and an unavailable team.
- `nessie_team_list` reports verified teams + `teamAccess` (`all`\|`selected`\|`fixed`); public-name lookup outages fall back rather than failing; partial team IdP timeouts keep other verified teams. Pass `teamId` per call/runner. Device grant is single-team.

### RFC 8628 device authorization grant — CLI agents with no browser

JSON endpoints advertised under `x-nessie-device-authorization` in protected-resource metadata:
1. `POST /mcp/auth/device` (optional `"refresh": true`) → `{ device_code, user_code, verification_uri, verification_uri_complete, interval, expires_in }`.
2. Human allows/denies at `/settings/security?code=<user_code>`. Editing the code or closing the review discards the choices, even when the same code is entered again. A refused save in the same review keeps the choices for a manual retry.
3. Poll `POST /mcp/auth/token` (`authorization_pending`/`slow_down`/`expired_token`/`access_denied`) → `nag1_` (plus `refresh_token` + 1 h `expires_in` if `refresh: true`; refresh via `{ "grantType": "refresh_token", "refreshToken": "…" }`).

### Mailbox review

Keep choices fixed while a decision is pending. On `MAILBOX_SELECTION_INVALID`, clear the refused mailbox choices and reload the selected team's list. Keep the other permissions and let the person choose again. This applies to device codes, browser sign-in, a resumed team's mailbox step and adding a team to an existing program. Never resubmit automatically.

## Clients

See [paired-agents/clients.md](paired-agents/clients.md).

## Agents

Scopes: `agents_read`, `agents_write` (both offered on empty-scope requests). Tools in `api/src/mcp/tools/agents.ts`, `agent-access.ts`, `agent-settings.ts`, `agent-triggers.ts` call `prepareActorHumanAuthority` before sharing UI services (`agentsCall` returns service code/words).

| Tool | Scope | Service / Rules |
|---|---|---|
| `nessie_agent_create` / `nessie_agent_update` | `agents_write` | `POST /api/v1/agents` → `createAgentForPerson` (`agent-creation.ts`, requires [model level](inference-model-availability.md) + `visibility`; private cannot become team) / `PUT /api/v1/agents/:agentId` → `updateAgentForPerson` (`agent-configuration.ts`: reasoning effort, working context, call voice, to-dos switch for org owner/admin, advisory credit cap, `memoryEnabled`) |
| `nessie_agent_get` | `agents_read` | Settings, fixed delegation mode/surface policy, conversations, `coreDocuments` (`AGENTS.md`, `personality.md` page IDs) |
| `nessie_agent_team_get` / `nessie_agent_sub_agent_write` | `read` / `write` | [Sub-agents](specialist-teams.md#ready-made-sub-agents); connecting 2 agents needs edit on both |
| `nessie_doc_get` / `nessie_doc_source_update` / `nessie_doc_update` | docs | `agentInstructions` + `agentCoreDocumentEditRefusal` with receipt; needs agent field authority + canonical MD name (`AGENT_CORE_FILENAME_REQUIRED`, `AGENT_CORE_FILE_REQUIRED`) |
| `nessie_agent_config_get` | `agents_read` | `aspect`: skills/memory, `channels`, access/computers |
| `nessie_agent_skills_set` | `agents_write` | Against policy revision (`memoryEnabled` separate via `nessie_agent_update`) |
| `nessie_agent_channel_set` | `agents_write` | `add`/`remove` via `bindAgentToChannelAsPerson`/`unbindAgentFromChannelAsPerson` (`agent-channel-bindings.ts`); org owner/admin only, never DM/system |
| `nessie_agent_triggers_list` / `nessie_agent_trigger_write` | `read` / `write` | `POST /api/v1/workflows/agents/:agentId/triggers`, `PUT`/`DELETE /api/v1/workflows/triggers/:triggerId` (`agent-trigger-writes.ts`, `create`/`update`/`delete`); schedule captures person origin; webhook secret never tool input |
| `nessie_agent_access_set` / `nessie_agent_computer_access_set` | `agents_write` | **Person-only** (`PERSON_REQUIRED` for non-person). Ordinary tools via PUT; explicit grants/cloud browser via `setAgentExplicitToolGrantsAsPerson` (`agent-tool-grants.ts`, org owner/admin, all-or-nothing, refuses computer tools); computer agents via `applyExecutorAgentAccessChange` |
| `nessie_agent_template_get` / `nessie_agent_template_write` | `read` / `write` | Live `User.superAdmin` only (`SUPERUSER_REQUIRED`); saves draft + starts check (publish is admin button only) |
| `nessie_agent_package_export` | `agents_read` | Publish-capable caller; no memory/conv/record/creds (images/skill files in ZIP only) |

- Telephone voice tools: `agents_read` / `agents_write` (PA requires org admin) ([voice-calling](voice-calling.md#agent-telephone-voice-over-mcp)).
- Browser-only: portrait, transfer, delete, mailbox/app grants, research grant, webhook signing secret, hiring recruits ([nessie-recruits](nessie-recruits.md)), pending instruction drafts ([agent-documents](agent-documents.md#reviewing-instruction-drafts)).
- Ticket work has no machine access of its own: a ticket workflow runs on the computers already assigned to the agent. Assign or remove them in Computers or with `nessie_agent_computer_access_set` ([ticket-work-machine-access](ticket-work-machine-access.md)).
- Tests: `api/test/mcp-agent-tools-db.test.ts` (`test:sub-agent-templates`); `mcp-agent-edit-tools{,-db}.test.ts` (`test:agent-mcp-edit`).

## Mail

See [connected-mailboxes/mcp.md](connected-mailboxes/mcp.md).

## Calendar

Scopes: `calendar_read`, `calendar_write` (calls `api/src/services/team-calendar.ts`: `readTeamWeekForPerson`, `scheduleMeetingForPerson`, `commonFreeTimeAnswer`, `writeScopedSettingView`; personal-level rows only).

- `nessie_calendar_get` (`read`): `from`, `to` (≤42 d), `people`, `freeMinutes` (hidden/unreadable = unknown, never free; shared `meeting` = 1 event).
- `nessie_calendar_availability_get` (`read`): own `timeZone` + level + device-follow flag, working hours, time off, team visibility.
- `nessie_calendar_preferences_set` / `nessie_calendar_time_off_write` (`write`): own prefs/time off; `timeZone` stored canonical as chosen ([person-settings](person-settings.md#time-zone)).
- `nessie_calendar_meeting_create` (`write`, open-world): invites external guests on own connected calendar only; errors: `not_connected`, `needs_permission`, `needs_reauthorization`, `ambiguous`; unconfirmed provider → `outcome: "unknown"` (never retry).
- Nessie calendars ([nessie-calendars](nessie-calendars.md)): `nessie_calendar_list`, `nessie_calendar_write` (calendars + who plans them), `nessie_calendar_event_write` (events, shifts, journeys; via `/api/v1/comms/calendars` services; nothing leaves Nessie, so not open-world).
- Shifts: `nessie_schedule_get` (range + crews, places, vehicles, checks), `nessie_calendar_event_get`, `nessie_calendar_linked_get` (`read`); `nessie_schedule_write` (publish, copy), `nessie_schedule_resource_write` (crews, places, bookables), `nessie_calendar_shift_respond` (answer, start, finish, take; the person themselves only) (`write`).
- Gate: `test:family-calendar` (`mcp-calendar-tools-db.test.ts`, `nessie-calendars-db.test.ts`).

## Finance

Explicit opt-in `finance_read` / `finance_write` (never granted by empty scopes or inheritance; [finance-mcp](../testing/finance-mcp.md)).

- `requireFinanceHumanAccess` / `prepareFinanceNativeAccess` re-read live credential row (in-house agents/delegations carrying a credential id refused).
- **Prepare, never post:** `finance-intents.ts` classifies commands; posting/imports/sign-offs/bills/legal/settlement/numbering/delivery/books open an approval request the person decides in Finance (the legacy `import` command is a navigation handoff) and direct saves are refused in `saveFinanceCash`/`saveFinancePayable`/books. Non-view admission refuses paired programs unless writer declares `pairedPreparation` (cash preparation only).
- Answers commit to audit chain before release, then re-prove resources, sources, credential, scopes, team, and person (`ConsumedSourceSink` rules unchanged for native Finance).

## Tool sections

All new tools must use section discovery. There is no limit on the number of section tools.
Keep the handshake and indexes small as the registry grows. Clients discover the section, choose a tool,
then request only the named schemas they need. The response size limits below apply to the full registry.

`tools/list` exposes discovery + runner tools only, byte-identical across credentials/scopes/teams (MC-S2).

1. `nessie_team_list`, `nessie_team_target` (fixed URL + args).
2. `nessie_tool_section_list` (`domain`, `section`, `query`; returns `domains`, `sections`, `scopes.{read,change}`, `missingScopes` advisory, workflow skills — no tool names on bare list).
3. `nessie_tool_section_get` (`section` → skill + index, no schemas; `tools` → descriptions, effects, JSON input schemas).
4. `nessie_skill_get` (section id or workflow skill id + schemas of tools it names).
5. `nessie_tool_run_read`, `nessie_tool_run_write`, `nessie_tool_run_delete` (`{ name, arguments }`, plus `teamId` on multi-team; argument-dependent `effectForInput` enforces matching runner).

- Direct `tools/call` still works through identical checks. `missingScopes` is advisory; `clients_send` required for customer sends/newsletters/spending/calls.
- Invalid runner input returns `isError` with `MCP_TOOL_INPUT_INVALID` (`name`, `section`, `issues[]` paths) before entering any team (`mcp-error-mapping.test.ts`, `mcp-board-writes.test.ts`).
- Fixed team URL `/mcp/teams/<id>` leaves `tools/list` unchanged; `runAdmittedTool` accepts omitted/matching `teamId` and refuses others with `TEAM_NOT_CONNECTED`.
- Compact JSON results; >50,000 chars logs warning (untruncated). `mcp-discovery-shapes.test.ts` pins caps: section list ≤16,000 chars, section answer ≤12,000, instructions ≤3,000; `NESSIE_MCP_SERVER` v`2.0.0`. Tables shown when enabled; `documents` domain holds `documents` + `spreadsheets`; `approvals` holds queue + decision writers ([mcp-human-approvals](mcp-human-approvals.md)).

### Section skills

Typed code per section in `api/src/mcp/skills/` (`ToolSection.skill` required; `renderSkill` viewer-independent, grants nothing). Minimum shape: `when`, `things`, `rules`, `elsewhere`. Backticks for scopes/params only; bare tool names; no counts, viewer text, or URLs.

`api/test/mcp-skills.test.ts` checks D1–D12 (tool existence, backtick hygiene, `things` source tool, probed scopes, ≤2,600 chars/skill, ≤110/`when`, ≤32,000 w/ schemas, `toolSetHash`, `ObjectKind`/`EntityLinkType`). Workflow pilot: `projects.ticket-context` (`NESSIE_MCP_SKILL_EVAL=1`).

## The tools

| Tool | Scope / Runner | Key contract |
|---|---|---|
| `nessie_project_list`, `nessie_project_create`, `nessie_project_update` | `boards_*` | `projectId`, `abbreviation`, `sharedTeams` |
| `nessie_board_create` | `boards_write` / write | `projectId`, `name`, UUID `idempotencyKey`, optional `copyFromBoardId`; returns `board.{id,name,columns}`, `types` (`role: "epic"`), `boardUrl` (omitted for Family); replay-safe per org/team/person/credential (mismatch → conflict; archived → `archived: true`; deleted keeps key spent) ([board-lifecycle](board-lifecycle.md#paired-board-creation)) |
| `nessie_board_get` | `boards_read` / read | Columns, types, epics w/ progress; NO tickets (`mcp-task-search-db.test.ts` caps ≤20k chars, no `tasks` key) |
| `nessie_task_search` | `boards_read` / read | `searchTasksForUser` / `TicketSearchFilters` (`GET /api/v1/tasks/search` keeps all-word match; `TASK_SEARCH_EXCLUDED_FILTERS`, parity-tested); limit 25 (max 50); any-word `text` matching `number`/`key` (`ERP-42`); cursor bound to credential (`CURSOR_INVALID`); disclosure-filtered (`board-task-disclosure.test.ts`) |
| `nessie_task_create` | `boards_write` / write | `POST /api/v1/tasks` / `CreateTicketInputSchema`; required `projectId`, `parentTaskId`/`parentTicketId`, `assigneeUserId`/`assigneeAgentId` (`nessie_task_assignee_list`), `ownerUserId`, `iterationId`, `storyPoints`, `dependsOnTaskIds` (no `attachmentIds` — use `nessie_task_attachment_add`) |
| `nessie_task_get`, `nessie_task_dependency_list`, `nessie_task_dependency_update` | `boards_read`/`write` | `dependencies`/`blocking`, `addTaskIds`/`removeTaskIds` (atomic, cycle refusal), readable `documents` (`documentsNotRead`) ([ticket-numbers-and-dependencies](ticket-numbers-and-dependencies.md)) |
| `nessie_task_delete` | `boards_write` / delete | Native tickets only (`taskId`); mirrored managed at source |
| `nessie_task_document_link_add` | `boards_write`+`documents_read` / write | `POST /api/v1/knowledge/tasks/:taskId/links` (`{ taskId, pageId }`, `addTaskDocumentLink`, `kb.page.ticket_linked` audit); returns `copy_required`+`personStep` if project cannot read page (only creates project Documents space if absent). No unlink tool |
| `nessie_table_list`, `nessie_table_describe`, `nessie_table_query`, `nessie_table_alter`, `nessie_table_rows_write` | tables | `remove_column`, `delete_table`, `emptyUnconvertible`, `delete`, `deleteWhere` take **delete** runner; rest **write** (`mcp-table-tools.test.ts`) |
| `nessie_sheet_describe`, `nessie_sheet_read_range` | docs | Spreadsheet by `pageId` |
| `nessie_doc_create` | `documents_write` | Absent `spaceId` creates My Docs (`ensureMyDocsSpace`) |
| `nessie_doc_search`, `nessie_doc_list`, `nessie_doc_versions`, `nessie_doc_get` | `documents_read` | `list`: 100/page (max 200); `versions`: 50 newest first; sealed 10 min cursors (`CURSOR_INVALID`); `get` returns `tickets`/`ticketsNotRead`; published-only gets published projection only ([document-search-and-history](document-search-and-history.md)) |
| `nessie_channels_search` | `channels_read` | Shared search, per-kind coverage, credential-bound cursor |
| `nessie_doc_sharing_get`, `nessie_doc_sharing_set` | `documents_{read,write}` | `get`: `link`/`list` (org owner/admin)/`policy`. `set`: `revoke` (delete runner), `policy_set` (write runner). Link creation stays in browser ([document-public-links](document-public-links.md)) |

- Every tool declares `effect` (`read`/`write`/`delete` → `readOnlyHint`/`destructiveHint`; `mcp-oauth-rules.test.ts` pins `_list`/`_get`/`_read`/`_export` to `read`), unique capitalised `title`, and unique section description (`mcp-tool-sections.test.ts`). Declared `requiredScope` checked before `run`.
- `POST /mcp` body limit `MCP_REQUEST_MAX_BYTES` (covers base64 `MCP_ATTACHMENT_MAX_BYTES` 10 MiB; `mcp-request-size.test.ts`). `GET`/`DELETE /mcp` → 405.

## Discovery

Derived from `NESSIE_MCP_SERVER` (`api/src/mcp/server-identity.ts`):
- `GET /.well-known/ai-catalog.json` (SEP-2127; static copy on `nessie.works`).
- `GET /mcp/server-card` (`works.nessie/nessie`, streamable HTTP URL, protocol versions; no tools listed; checked against `api/test/fixtures/mcp-server-card.schema.json`).
- Metadata docs name `https://nessie.works/docs/connect`.
- `GET /.well-known/openai-apps-challenge` (`NESSIE_OPENAI_APPS_CHALLENGE`; 404 unset).
- `nessie.works/llms.txt`, registry proof `nessie.works/.well-known/mcp-registry-auth` ([mcp-directory-submissions](../mcp-directory-submissions.md)).
- Short alias `https://nessie.works/mcp` proxies `/mcp`, `/mcp/server-card`, and protected-resource paths; `NESSIE_MCP_ALIAS_ORIGINS` (`resolveMcpResourceOrigin`, `mcpResourceOrigins` in `api/src/lib/public-origin.ts`) echoes origin as RFC 8707 `resource` (sign-in stays at API origin).

## The surface

- `/settings/security` (**Programs signed in as you**, self-only; `?code=<user_code>`, `?authorize=<request>`, `/settings/security/programs/:id`).
- `/admin/security?tab=programs` (**Programs signed in as people**, `OrganizationProgramsSection`, `/admin/security/programs/:id`; org owner/admin sees all org credentials + pairing switch).
- Never label either "agent access": use **pair**, **paired agent**, **Allow / Don't allow** (never "approve").

### Personal Security navigation

- Shared `CodeInput` (uppercase auto-advance, tap-to-replace, in-place delete, paste w/ or w/o separator, autofill; 2 rows phone / 1 wide). Incomplete code makes no lookup; buttons stay outside scroll body; invalid/expired shows error; failed decision keeps code for retry; closing before load just dismisses.
- Tabs: Devices and Programs (also `/admin/personal` mirror). `?code=`/`?authorize=` select Programs before opening `PairingDecision` Dialog; one bottom pager per active tab; local password Dialog in header.
- Gate: `@nessie/admin test:e2e:agent-pairing` (`--webkit` optional, `NESSIE_PAIRING_ARTIFACTS_DIR`, `--before`, `NESSIE_AGENT_PAIRING_E2E_FIXTURE=1`). Device request appears in Programs only after client redeems code before expiry.

## OAuth credential issuance and recovery

- `/mcp/oauth/token` uses the API instance's `authorizeUoa` (same encrypted custody as MCP requests). Code redemption + credential + extra-team grants commit atomically: `temporarily_unavailable` (HTTP 503) rolls back so unexpired code/refresh retries; denied → `invalid_grant`. Callbacks stay registered URI (HTTPS or loopback).
- Gate: `pnpm exec turbo run test:mcp-oauth --filter=@nessie/api --concurrency=2` (isolated migrated `DATABASE_URL`, `TZ=UTC`).
