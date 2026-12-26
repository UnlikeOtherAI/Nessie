# Personal-assistant tools and route mirroring

**Scope:** PA & global-agent tool mirroring, `project_operator`/`project_creator`, PA triggers, `tool_catalog` discovery, exact scheduled messages, household & mailbox arrival rules.
**Gate:** `test:agent-email-identity`, `test:conversation-actions`, `test:scheduled-messages`, `test:family-helpers`, `test:family-rules`; `packages/runtime/test/personal-assistant-toolset.test.ts`, `worker/test/tool-policy.test.ts`, `worker/test/db/personal-assistant-board-create.test.ts`, `admin/test/agent-tool-access-catalog.test.ts`, `worker/test/db/project-operator*.test.ts`, `worker/test/db/project-creator.test.ts`, `api/test/personal-assistant-trigger-routes.test.ts`.

## Invariants

- **Shared-room PA presence** (`Add my assistant` or interactive `pa_join_channel`): retains owner's verified authority ref; message identifies requester, binding identifies owner. Both must stay authorized in selected team and room. Removing presence ends tied work including queued work.
- In company-managed orgs (no `organization_members` row), the owner's proof establishes membership; if UOA gives no answer, the question stays queued (never cancelled). Prior placements without owner proof require explicit owner placement before answering someone else. Private owner reads (incl. `kb_page_read`) stay withheld via shared PA policy.
- **Clients/CRM/outreach/watches:** person-requested catalogue, typed records/fields, outreach/templates, personal watches, and machine-only profile ops share [outreach.md](outreach.md#internal-management-tools) & [clients-crm-records.md](clients-crm-records.md#agent-and-public-mcp-adapters); exact PA-home or granted bound-project source is re-read before the canonical API service runs. Native tools alone do not configure typed field presentation.
- **App offers (all agents):** `app_search` & live-turn `app_connect_request` use the Apps catalogue; card grants nothing and presses recheck the intended person's access. `app_search` returns connected, Nessie-made/reviewed, org-owned apps; unreviewed only if the low-cost helper confirms the service's own maker publishes them (fail closed). `web_fetch` 401/403/404 on a live turn points to the card; rejected creds emit server-authored recovery cards for ordinary agents & routines ([app-store.md](app-store.md)).
- **Single input schema per verb:** `CreateTicketInputSchema` (`@nessie/schemas`, `task-create.ts`) is parsed by `POST /api/v1/tasks`, `ticket_create`, and `nessie_task_create`; builtin `parameters` & MCP schemas generate from `createTicketFieldsFor`, output feeds `createProjectTask`. Door deltas live only in `CREATE_TICKET_SURFACE_DIFFERENCES`; aliases in `CREATE_TICKET_ALIASES` ([step5-verb-ticket-create](../plans/2026-12-09-nessie-ontology/step5-verb-ticket-create.md)). Other ticket verbs remain per-door.
- **Route mirroring:** PA tools in `worker/src/run/pa-tools/provisioning.ts` & `worker/src/run/pa-tools/team-structure.ts` call shared `@nessie/team-admin` functions (same pattern as `@nessie/mcp-manage`) re-exported by `api/src/services/*` — never duplicated in `pa-tools`.
- Member-level routes use `requireActorContext`. Role comes from live `OrganizationMember` at call time (`resolveActingMember`), never enqueue-time `actorContext`; deactivated membership fails.
- Admin-gated tools stay visible and refuse in words (per `pa-tools/connectors.ts`). Every ID-taking tool ships with its resolving read. Shared records (`ChannelRecord`, `AgentRecord`, `AgentTriggerRecord`, `CreateAgentTriggerBody`) live in `@nessie/schemas` (`api/src/contracts` re-exports).
- **Live identity authority:** `resolveLiveActingMember` (`pa-tools/access.ts`) reuses `resolveRunLiveEntitlements` (fresh UOA authority for bound roles & active selected teams; never falls back to local mirrors; local resolver only in unbound local mode). `ActingMember` keeps canonical requester attribution & run-team scope.
- **PA holds every callable builtin:** `isPersonalAssistantToolEligible` (`@nessie/schemas`) over `PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS` (`BUILTIN_TOOL_DEFINITIONS`) ignores stored `false` and requires no `requiresExplicitGrant` allow.
- Excluded from PA eligibility: `identityDelegatedOnly` (via `agent_handoff`), `sharedAgentOnly` (`agent_peer_delegate`), capability grants (`project_operator`), and workflow-only step tools. Gate: `worker/src/run/tool-policy.ts` (`authorizeToolCall`).
- API projects `heldByPersonalAssistant` onto `/api/v1/integrations/tools` and Admin › Tools registry rows. Surfaces query `agentHoldsExplicitBuiltin` (`@nessie/runtime`), never stored policy (cloud browser routes/grants, `browserEnabled`, Check access Gmail/Calendar/mailbox/browser, Designer `agent_tool_access_inspect`); `usePersonalAssistantToolCatalog` renders all on with no switches.
- **Remaining PA bounds (structural):** org registry switch, `requiresLiveRequester`, shared-room presence withholding (`isWithheldFromPersonalAssistantPresence` keeps explicit per-agent allow requirement), sub-agent limits, and resource-level gates (connected mailbox row explicitly granted by private owner to PA; other system agents & shared-team mailbox grants excluded). PA schedules hold explicit-grant builtins (`send_message`, Gmail, Calendar, M365; `requiresApproval` sends still wait).
- **Private to-dos:** enabled in requester's exact private home with trusted principal across instances, templates, prompt facts, and realtime (no access for other members/admins; absent on shared-room PA presence). Task-owned Checklist follows ticket access. Personal templates save active without org publication; shared-agent proposals need admin approval.
- **Call/meeting tools:** `meeting_link_create` & `call_start` are separate PA-only builtins (no explicit grant today), re-read live acting membership, refuse unattended runs, and call `@nessie/team-admin` helpers without duplicating gates.
- **Agent edit authority** (`@nessie/team-admin` `agent-edit-authority.ts`, mirrored in `admin/src/components/features/agents/agent-edit-authority.ts`): private → live owner; person-owned → owner + org owners; team-owned (`ownerUserId` null) → entitled + org owners; `systemManaged` → nobody ([agent-ownership.md](agent-ownership.md)). Ownership transitions & `todosEnabled` keep narrower gates.
- Private transfer refused `AGENT_PRIVATE_TRANSFER_UNSUPPORTED`. Private owner deactivation disables only private triggers in membership tx (aggregate audit, no auto-resume); `GET /api/v1/agents/paused-private-count` returns count only. Worker re-checks destination before inference (home DM or own trigger thread).
- **Excluded from PA:** agent create/redesign, agent delete, policy-target mutation, DeepWater bundle. `schedule_task` schedules *self*; `agent_trigger_create` targets *another* agent. Project → team → channel stays 3 calls via `loadChannelTeamProject` (current schema order; target in [team-model.md](team-model.md)).
- **`kb_page_presence`:** mirrors `GET /api/v1/knowledge/pages/:pageId/presence` (`collab.presence`) under `kb_page_read` admission; in `PA_PRESENCE_PRIVATE_READ_TOOL_IDS` ([collaboration-presence.md](collaboration-presence.md#agents)).

## Tool & route contracts

| Tool | Shared service / route | Auth / scope & notes |
| --- | --- | --- |
| `agent_list` (`safe: true`) | `listAgentsForUser` / `GET /api/v1/agents` | Active member; team-wide entitlement; stamps sink (private agents, non-public bound channels). |
| `channel_create` | `createChannelForUser` / `POST /api/v1/messaging/channels` | Active member; team default: `teamId` → session/action team → channel team. Omitted `visibility`: `private` in `system_agent` DM, `public` in PA, `protected` on operator arm. |
| `agent_create` (`identityDelegatedOnly`) | `assertAgentModelSelection` + `createAgentRecord` / `POST /api/v1/agents` | Designer only. Drops `agentKind`/`systemManaged`/`surfacePolicy`/`delegationMode`/`parentAgentId`. Private creation = 1 tx (`agent:{org}:{owner}:{agent}` DM, sole owner, default thread, home binding; DB constraints enforce). `assertGenericAgentToolPolicyInput` blocks `requiresExplicitGrant` & DeepWater marker. Model (`agent_create`/`agent_update`): `modelTier` (residency-checked) or personal `provider`+`model`; org-paid pair refused `AGENT_MODEL_TIER_REQUIRED`. |
| `agent_conversations_list` (`safe: true`) | `listAgentConversationsForUser` (`packages/team-admin/src/agent-conversations.ts`) / `GET /api/v1/agents/:agentId/conversations` | Active member; resolves `threadId` for `conversation_reference`. |
| `agent_conversation_start` | `startAgentConversation` (`packages/team-admin/src/agent-conversations.ts`) / `POST /api/v1/agents/:agentId/conversations` | Active member; allowed unattended. Creates `Thread`, posts opening msg via `createAgentMessage` + `computeDelegatedPostBasis` (subtracts requester scopes only when dest audience is requester); claims target run atomically with doorway msg. |
| `agent_conversation_move` | `requestConversationMove` (`packages/team-admin/src/agent-conversation-move-request.ts`) / `POST /api/v1/agents/threads/:threadId/move-updates` | Requires `personsOwnChatTurn` (`worker/src/run/pa-tools/own-chat-turn.ts`, incl. post-Restart). Run note names tool only then & when something reports into chat. Message+args key new convo & card (idempotent on restart; [D3](../plans/2026-12-17-agent-conversation-organisation.md)). |
| `agent_bind_channel` | `bindAgentToChannel` / `POST /api/v1/agents/:agentId/bindings` | 4 gates: `getChannelIfMember`, non-null `systemChannelType` refusal, owner, `checkPolicy(…,'agent','bind',…)`. |
| `agent_trigger_create` | `createAgentTrigger` (`CreateAgentTriggerBodySchema`) | Stamps `launchOrigin` + `actionContext.uoaIdentity` on scheduled/interval (signing deploy refuses without); `authorUserId` grants nothing. Schema prose from `AgentTriggerConfigInputSchema`; `ticket_changed` `TriggerConfigRefusalError` returns field-level `TRIGGER_CONFIG_REFUSED` ([ticket-work.md](ticket-work.md)). |
| `agent_avatar_generate` (`identityDelegatedOnly`) | `generateAgentAvatar` + `updateAgentAvatar` / `POST /api/v1/agents/:agentId/avatar/generate` → `PATCH …/avatar` | Order: access read → `assertAgentEditAuthority` → billed Ledger call → PATCH. `systemManaged` returns `Agent not found` (unlike `agent_avatar_update`/`canEditAgent`). `style` persisted via `agentAvatar.style` ([scoped-settings.md](scoped-settings.md); locked house style refuses as `PUT /api/v1/workflows/settings`); `instructions` never stored. |
| `project_list` | `listProjectsForUser` + `listTeamsForOrganization` / `GET /api/v1/tasks/projects` | Active member, selected team; owners/admins see all team projects. Stamps `project:` only on membership arm (never owner arm). |
| `project_create` | `createProjectForUser` / `POST /api/v1/tasks/projects` | Active team member; `teamId` optional, defaults to & restricted to selected team. Creates single owner-membership row, default board, General channel. |
| `project_delete` | `deleteProject` | Live private PA or Designer turn only (no grants/schedules/shared presence). Uses `resolveLiveActingMember` + `canModifyProject`; keeps soft delete, team boundary, knowledge/executor/UOA-team blocks; audits `project.deleted`. |
| `team_create` | `createTeamForUser` / `POST /api/v1/identity/teams` | Org owner/admin. Out-of-org `projectId` → indistinguishable not found. |
| `meeting_link_create` | `createCallLinkForTeamUser` / `POST /api/v1/messaging/meetings/links` | PA-only; passes `organizationId` = `resolveActingMember().organizationId`, `entitlement: 'team_member'`. Cross-org team → `Team not found`. |
| `call_start` | `startCallForUser` | PA-only; leaves `expectedOrganizationId` unset so target channel's org is resolved & checked. Cross-org channel → `Channel not found`. |
| `ticket_board_create` | `projectFor` / `POST /api/v1/tasks/projects/:projectId/boards` | Allowed on PA (not `requiresLiveRequester`) and on `project_operator` arm (grant satisfies explicit allow). |
| `email_account_update` | `updateMailboxConnection` | Live requester turn; no password or mail server in schema ([private-accounts.md](connected-mailboxes/private-accounts.md#editing-a-connected-mailbox)). |
| `member_guidance_add` | `resolveSupervisionStanding` + `addGuidanceLine` / `POST /api/v1/identity/people/:userId/guidance` | Live requester = team admin by live role; target = ordinary team member (never self/admin); writes & audits ([member-agent-rules.md](member-agent-rules.md#from-the-personal-assistant)). |

`pa-tools/channels.ts` delegates to `channel-manage.ts`; `canModifyChannel` lives in `resource-authority.ts` beside `canModifyProject`.

## The project-operator capability

- **Registry grant (not a tool):** `project_operator` (`packages/runtime/src/builtin-project-operator-tools.ts`) sits in `CAPABILITY_GRANT_DEFINITIONS` (`SYSTEM_TOOL_DEFINITIONS` yes, `BUILTIN_TOOL_DEFINITIONS` no). Protected like `requiresExplicitGrant`; editable only via agent Access tab switch or Designer `agent_tool_access_set`; org registry switch off disables the arm.
- **Admission (`worker/src/run/project-operator-admission.ts`):** `loadProjectOperatorFacts`, `projectOperatorRefusal`, and `resolveRunProjectOperatorToolIds` run once at setup (for `resolveAgentTools` & `authorizeToolCall`) and again per call (`assertProjectOperatorCall` in `worker/src/run/pa-tools/project-operator.ts`, with `actingFaceOf` distinguishing PA / global-home / operator). All required:
  1. Grant `true` and registry switch on.
  2. Live ordinary channel of a real project (standard type, not archived, no system type, no DM key, not org-wide `channelRoot`) that the agent is bound to.
  3. Ordinary shared agent (not PA, `systemManaged`, global, or spawned child); user actor interactive turn; **no action purpose** (allow-list excludes `ticket.work`, peer delegation, channel-policy, briefs, deliveries); `effectiveUserId` absent or actor.
  4. **`isPersonsOwnTurn`** (mirrors `executor-lease-carry.ts`): job message = run trigger; trigger & every drained message is `user` by actor in this conversation, not deleted, with composer person-authorship marker; replay (Continue, card/approval resume, Restart) has `resumedByUserId === actor` (`restartRun` stamps it).
- **Refusals:** off-turn call returns `PROJECT_OPERATOR_LIVE_TURN_REFUSAL` / `liveTurnDenialMessage`; other refusals return one condition-free sentence.
- **`requiresLiveRequester`:** workflow writes + `ticket_board_column_create`/`_update`, `kb_space_create` fail gate with `live_requester_required` on any arm unless user actor interactive turn (incl. PA `schedule_task` fires). Re-checked by `resolveOperatorAwareMember(context, toolId)`.
- **`PROJECT_OPERATOR_TOOL_IDS`:** `project_list`, `project_structure_read`, `project_create` (returns starting board+columns), `team_create` (owner), `channel_create` (defaults `protected`), `ticket_board_create` (returns columns), `ticket_label_create` (channel project or `canModifyProject`), `ticket_board_column_create`, `ticket_board_column_update` (`requireProjectModifier`), `kb_space_create` (project member, `knowledge_space:create`, idempotent Project Documents or named space, audits `kb.space.created`), `agent_trigger_create`, `agent_trigger_update` (owner; self or agent in this project's channels working in this project; field-level refusals), `workflow_create`, `workflow_update`, `workflow_install`, `workflow_trigger_create`, `workflow_run`. Never includes project membership or channel binding.
- **Workflow writes:** `personalAssistantOnly` + `projectOperator` + `requiresLiveRequester`; `workflow_list`, `workflow_preview`, `workflow_run_status` stay ordinary. `createWorkflowTrigger` records `config.authorUserId` (authorship only).
- **Disclosure:** `blocksPrivateConversationWrite` `operatorVerb` ([requester-authority.md](disclosure-boundaries/requester-authority.md)) opens only when requester can read every source used right now (unattended closed; reads open). Board/column/label/space also check `assertProjectWriteDestination`; `workflow_create`/`workflow_update` stay closed after private read; memory recall uses project-write containment.
- **Machine access:** operator-created `ticket_changed` trigger answers "Machine access: not set up" and writes `trigger_machine_access` bell (`raiseTriggerMachineAccessAttention`, no push/realtime) while agent live, no standing policy `preparing`/`live` in `executor_standing_policies`, recipient still org owner.
- **Tests:** `worker/src/run/project-operator-admission.test.ts`, `worker/test/db/project-operator.test.ts`, `worker/test/db/project-operator-verbs.test.ts`, `worker/test/workflow-authoring-regression.test.ts`, `api/test/project-operator-workflow-grants-migration-postgres.test.ts`, `admin/test/alert-row-trigger-machine-access.test.ts`, `admin/e2e/tool-access-ui-proof` (`/admin/agents/:id?tab=access`).

### Create projects (`project_creator`)

- Second `CAPABILITY_GRANT_DEFINITIONS` entry (off by default, never a tool, protected via `findProtectedExplicitToolPolicyKeys`); opens only `project_create` & `project_list` (`PROJECT_CREATOR_TOOL_IDS`).
- `projectCreatorRefusal`: operator verdict with own grant/switch, permitting project room **or** live bound DM (`type: 'dm'`, DM key, no system type). `isLiveRequesterTurn` = `isLiveRequesterRun` without DM exclusion; `isPersonsOwnTurn` unchanged.
- `admittedProjectOperatorToolIds` returns operator set, else creator set, else none; `assertProjectOperatorCall` checks the named verb. `project_create.teamId` optional (defaults to run team).
- Disclosure: `blocksPrivateConversationWrite` (`worker/src/run/execute/private-conversation-write-gate.ts`). `project_create` stays an ordinary identity-arm verb for Designer/PM.
- **Tests:** `worker/src/run/project-operator-admission.test.ts`, `worker/src/run/execute/operator-write-gate.test.ts`, `worker/test/db/project-creator.test.ts`.

## In a household

- Teams with `interface === 'family'` present PA as **Nessie** (`admin/public/family/helpers/nessie-*.webp`; stored row name unchanged), with identical tools.
- `personalAssistantInstructionsFor(interface, { supervised })` (`packages/team-admin/src/recruits/family/assistant-instructions.ts`) appends `FAMILY_ASSISTANT_HOUSEHOLD_ADDENDUM` or (supervised) `FAMILY_ASSISTANT_CHILD_ADDENDUM` via `loadRunContext` (`worker/src/run/execute/run-context.ts`) → `RunContext.interfaceInstructions` → `buildModelPrompt`, paired with `admitMemberRules` ([member-agent-rules.md](member-agent-rules.md#in-the-agents-instructions)).
- Gates: `test:family-helpers` (`@nessie/worker`, `@nessie/team-admin`), `test:family-rules`.

## The Personal Assistant's own triggers

- Shared rules in `@nessie/team-admin` `personal-assistant-triggers.ts`. Org owner/admin required; UI is conversation **Triggers** tab (`AgentTriggerPanel`, `isConversationTriggersTabAvailable` → `holdsTriggers`) & Automations (`agentsForTriggerType`); absent on global agents and PA shared agent page. `agent_trigger_*` still refuse PA.
- `createAgentTrigger` stamps `createdByUserId` + `launchOrigin` on every PA type; `resolveTriggerExecutionOrigin` reconstructs author on any wake (non-live; `requiresLiveRequester` stays closed; `worker/src/control/trigger-identity.test.ts`). `POST /api/v1/workflows/triggers/:id/reauthorize` repairs any PA type. Local installs check saved org/team/project membership first (lost access = restore-access failure; reauth only if proof needs it).
- `resolveAgentTriggerHolder`, `isAgentTriggerAccessibleToActor`, and `personalAssistantTriggerAuthorWhere` scope reads/lists/edits/deletes (`GET /api/v1/workflows/triggers`, `/api/v1/workflows/triggers/scheduled`, admin overview) to `config.createdByUserId` + conversation's team (`api/test/personal-assistant-trigger-routes.test.ts`). Cross-owner access returns not found; `isAgentAccessibleToActor` stays unaffected.
- Target must be author's own PA conversation (`TRIGGER_TARGET_INVALID` on `targetChannelId`); `ticket_changed` & `document_changed` refused (`TRIGGER_TYPE_UNAVAILABLE` on `type`).

### Arrival watches

- `watch_for`, `list_watches`, `stop_watch` → [arrival-watches.md](arrival-watches.md).

### Private mail arrival notifications

- Event trigger on PA in **Admin → Automations**: `events: ["comms.email.received"]`, `filter.connectionId`, `config.prompt` (clearing saves explicit empty prompt; every admitted wake appends bounded account/message/UID refs). Grants no mailbox read/send authority.
- Private SMTP/IMAP adds `filter.source: "mailbox"`. Transactional content-free arrival receipt on IMAP UIDNEXT increase carries `uidFrom` (inclusive), `uidUntil` (exclusive), `uidValidity` (no notify on connect, history import, expunge, UIDVALIDITY reset). Captures team + ownership revision (transfer away & back cannot revive old queued wakes/retries).
- Dispatch/retries recheck owner access, live UOA team authority, and private destination; lost authorization stops retrying (keeps history), temporary outage stays retryable. Shared mailbox listeners never infer PA subscriptions. Native Gmail/Outlook queues carry account/message/thread IDs, time, and structural attachment presence only (never sender/subject/content).

## Saved browser accounts and model plans

- `account_connections_list({ area })` (`'browser' | 'model_plans' | 'all'`, default `'all'`): metadata-only live-turn read for PA & Designer; calls Browserbase directory + `listUserSubscriptions` (incl. inactive plans). Rechecks UOA entitlement; never reads keys/key refs; records requester disclosure scope even on empty result; independent source failure = unknown (never empty list). Active browser rows without error emit no invented warning; setup links appear only when a family has no active account.
- PA is an editable protected-tool target (general config/model stay Nessie-managed); global specialists keep fixed toolsets.

## Secure entry into a page

- `browser_secret_request` & `browser_secret_fill` ride `browser_open`'s grant (live person's turn; team browser only in private conversation).
- `card_post` refuses `browser_field`; continuation card note gives only origin + fill ID (`<uuid>`), and `browser_secret_fill(fillId, nodeId)` types once into that origin's password field ([agent-cards.md](agent-cards.md), [disclosure-boundaries.md](disclosure-boundaries.md)).

## Integration setup on demand

### Amend recurring conversation work

- `schedule_task` accepts optional `id` from `list_scheduled_tasks` to replace instructions on that active task (omitting `id` creates and requires `schedule`). Omit `schedule`/`name` to keep cadence, next run, and label; changed cadence recomputes next run; same cadence preserves next occurrence.
- Destination, creator, launch authority stay unchanged; never creates a second task, revives a cancelled one, or overwrites concurrent changes; in-flight scheduler claim refuses for retry. Scoped to selected team + caller ownership; exact-ID list returns full instructions + destination. Model-judged intent only (saving vs running once).
- Gate: `test:conversation-actions` (Turbo).

### Discover operations

- Clients/social/newsletter list rules → [agent-communication-scope.md](agent-communication-scope.md). Malformed whole-call args fail before handler/queue ([tool-argument-contract.md](../testing/tool-argument-contract.md)).
- Execution-scoped `tool_catalog` snapshot (list/open/search/load/release) covers builtins, connected apps, and local computers. PA discovers agent creation/redesign as specialist-assisted and uses `agent_handoff`. Guides grant no access.
- `search`: short literal keywords chosen by model + optional capability/group filters (never reads user message). Exact underscore ID matches authorized op; else complete name segments (incl. original program tool name for shortened reviewed computer IDs) or literal metadata. Omitted query pages compact index; metadata feeds connector disclosure sink.
- Reference entries may live in groups (`agent-design` group opens record requester's user source). Main agents also hold non-releasable `capability_use` ([generic-workers.md](generic-workers.md#capability-workers)); inline/task workers do not.
- **Load semantics (`packages/runtime/src/tool-catalog.ts`):** wait for `load` result before calling (same-batch call fails). `operationIds` wins over `groupId` (+ optional `capabilityId`). Schema room = `catalogSchemaRoom` (1/4 real context window, no floor/cap). Full room evicts LRU ops into `released`; oversized selection puts overflow in `notLoaded`; op > entire room excluded (`reason: 'schema_too_large'`). A load that names some real operations activates them and lists the other names in `unknown`; it is refused only when no name is real. Capability door & intrinsic scheduling tools never release. `ToolCatalogResult.loaded` (not args) records connected-app disclosure scope.
- **Typed refusals:** `selectionError` (`wrong_namespace` | `unknown_id` | `reference_only`, supplied field, expected kind, `matches`, `recovery`) + `availableChildren`/`availableCount`/`nextCursor`/`oversizedChildCount` (≤8,000 serialized bytes), `success: false`, `correctable: true` (no circuit-breaker hit, no `loaded` receipt, exposed metadata still feeds disclosure sink). Dynamic batch updates reject invalid/over-budget sets atomically.
- Bounded to-do facts block directs multi-step tracking before replying ([agent-todo-lifecycle.md](../testing/agent-todo-lifecycle.md)); fresh checklist takes `title` + ordered `{ title, instructions }`, no existing id.

## Exact scheduled messages for every agent

- **Intrinsic quartet:** `schedule_message`, `schedule_task`, `list_scheduled_tasks`, `cancel_scheduled_task` belong to every agent incl. delegated workers; per-agent denies, registry switches, and catalog releases cannot remove them (structural customer/website/ticket-work/destination/owner/team checks still apply).
- **`schedule_message`:** requires trusted human authorizer; saves exact text (whitespace & Unicode kept; detected credentials redacted & reported). Replace via cancel + create (`schedule_task` cannot turn exact message into prompt).
- **Count gate (`worker/src/run/schedule-count-gate.ts`):** no hard limit; above 25 active schedules per (person, agent), further `schedule_task`/`schedule_message` waits for Approve card (agent owner if unattended). Completed one-offs are `done` and uncounted (`schedule_task` with `id` + new time reactivates; [done-schedules.md](done-schedules.md)).
- **Timezones:** recurring requires explicit IANA timezone (e.g. `cron: "0 7 * * *"`); one-off requires ISO timestamp with offset; never infers from server clock. Distinct recipient zones need separate conversations/schedules. Requires `cron-parser >=5.10.2` (DST 07:00 fix vs 5.5.0).
- **Delivery:** leased `AgentTrigger` scheduler dispatches without inference; occurrence receipt, message, disclosure basis/private lineage, and realtime outbox commit atomically (deterministic publishing key). System updates reuse `persistScheduledAgentMessage` (stable receipt UUID `messageId`, `push: 'none' | 'normal'`).
- Gate: `DATABASE_URL=… pnpm exec turbo run test:scheduled-messages --filter=@nessie/worker --concurrency=2`.

## Ordinary agents managing their own triggers in chat

- Shared agent with `project_operator` on person's own live composer turn in its DM may use project discovery and trigger CRUD for **its own triggers only**, targeting live channels in the selected team it belongs to. Re-reads grant, binding, and authorship per call.
- `project_structure_read` returns connected board source IDs & write mode. Create/retarget/resume require live binding; pause/delete allowed after archive/unbind. Disclosure follows [requester-authority.md](disclosure-boundaries/requester-authority.md); recall containment remains.
