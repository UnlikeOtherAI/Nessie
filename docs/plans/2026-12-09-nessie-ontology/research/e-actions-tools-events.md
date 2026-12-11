# E — the verbs: tools, actions, events, triggers and cards

> Checked independently on 2026-12-10. Corrections are listed under [Verification](#verification-2026-12-10) at the end of this file and override the text they name.

Research for the Nessie ontology proposal, section E. Read at revision `ba3d2a2240`
on 2026-12-09. This maps how Nessie works today; it does not design the ontology.

**Method.** Read-only. The worktree has no `node_modules`, so nothing was imported,
built or run. Counts come from a text parser kept outside the repository: it blanks
strings and comments, finds object literals, and follows imports and spreads from
each registry's root (`BUILTIN_TOOL_DEFINITIONS`, `nessieMcpToolSections`). Tools made
by factory functions were read by hand and added. Treat the builtin total as ±3 and
the MCP total as ±5. "Quoted" counts mean a quoted string equal to a tool id found in
a non-definition source file; such a string could name something else, so they are
upper bounds.

## 1. Inventory

### 1.1 Builtin tools: 433 in 24 categories

| Category | Tools | Category | Tools |
| --- | ---: | --- | ---: |
| `email-calendar` | 70 | `dashboards` | 17 |
| `agents` | 48 | `browser` | 14 |
| `clients` | 38 | `coding-sessions` | 7 |
| `projects` | 35 | `channels` | 11 |
| `knowledge` | 28 | `apps` | 10 |
| `files` | 21 | `scheduling` | 9 |
| `executors` | 20 | `tables` | 9 |
| `newsletter` | 19 | `web` | 6 |
| `conversation` | 18 | `agent-mailbox` | 5 |
| `spreadsheets` | 18 | `team` | 4 |
| `workflows` | 18 | `social` | 3 |
| | | `todos` | 3 |
| | | `calls` | 2 |

- **Root and vocabulary.** The list is `packages/runtime/src/builtin-tools.ts:121-478`;
  the vocabulary is `TOOL_CATEGORIES`, 24 entries at
  `packages/schemas/src/tool-categories.ts:19-364`, each with `id`, `label`,
  `description`, `discoveryBrief` and `operatingGuide`.
- **How counted.** 410 definitions are object literals in 69 files. 23 come from
  factories: `LIFECYCLE_TOOL_INPUTS.map`, 5 (`packages/runtime/src/builtin-agent-lifecycle-tools.ts:15-33`);
  `tool(...)`, 5 (`packages/runtime/src/builtin-dev-thread-tools.ts:6-28`);
  `lifecycleTool(...)`, 3 and a two-element `.map`, 2 (`packages/runtime/src/builtin-executor-tools.ts:73-90`, `:213-221`);
  `RETAINED_IMPORT_TOOL_OPERATIONS.map`, 8 (`packages/runtime/src/builtin-retained-import-tools.ts:4-12`).
  14 definitions take their category, or one flag, from a shared object through a spread
  (`management` at `packages/runtime/src/builtin-clients-management-tools.ts:12-16`,
  `common` at `packages/runtime/src/builtin-email-trigger-tools.ts:10-12`), and 26
  Microsoft tools take `safe` and `requiresExplicitGrant` from wrapper functions
  (`msRead`, `msWrite` at `packages/runtime/src/builtin-microsoft-tool-helpers.ts:3-9`).
- **Adjacent registries.** `WORKFLOW_TOOL_DEFINITIONS` holds 6 tools, 4 of which are
  not builtins: `state_get`, `state_put`, `message_send`, `change_detect`
  (`packages/runtime/src/workflow-tools.ts:9-106`). `SYSTEM_TOOL_DEFINITIONS`
  (`packages/runtime/src/builtin-tools.ts:498-503`) adds those 4, two capability
  grants that are never offered to a model (`packages/runtime/src/builtin-project-operator-tools.ts:23`, `:53`)
  and the coding-session grants (`packages/runtime/src/coding-session-grant-definitions.ts:4-31`).
  That last set has one entry per finite T3 operation, so its size is UNCONFIRMED;
  printing `SYSTEM_TOOL_DEFINITIONS.length` in a test would confirm it.
- **The standard's number is stale.** `docs/standards/tool-categories.md:25` says
  "116 tools across sixteen categories". Today it is 433 across 24.

### 1.2 Nessie as an MCP server: about 567 tools in 17 sections, plus generated ones

| Section | Section access | Tools | Note |
| --- | --- | ---: | --- |
| `projects` | `projects` | 28 | boards, tickets, comments, files, labels, types |
| `documents` | none | 30 | 17 document and space tools and 13 spreadsheet mirrors |
| `tables` | none | 9 | feature-gated |
| `agents` | `admin` | 31 | |
| `calendar` | `comms` | 15 | |
| `coding-sessions` | `dev` | 9 + generated | 8 retained-import, 1 schema read, plus one per bound T3 operation and 4 T3 catalog reads |
| `finance` | `finance` | 78 | every one through `financeTool(...)` (`api/src/mcp/tools/finance-access.ts:209-213`); 8 of them by way of a named wrapper |
| `website` | `admin` | 11 | 2 literals and 9 from `WEB_PAGE_TOOL_DESCRIPTORS.map` (`api/src/mcp/tools/site-pages.ts:36-53`) |
| `mail` | `comms` | 18 | |
| `channels-inbox` | none | 6 | |
| `clients-inbox` | `comms` | 42 | |
| `clients-outbox` | `comms` | 32 | |
| `clients-people` | `comms` | 85 | |
| `clients-campaigns` | `comms` | 74 | |
| `clients-channels` | `comms` | 47 | |
| `clients-phone` | `comms` | 47 | |
| `team` | `admin` | 1 | avatar upload |

- **How counted, and the total.** The 16 sections that are literals or simple factories
  sum to 554. `coding-sessions` adds 8 retained-import tools, 1 schema read, 4 T3
  catalog reads and one tool per bound T3 operation, so 567 plus that last number,
  which is UNCONFIRMED because it comes from the executor's registry at run time.
- **Root.** `nessieMcpToolSections` at `api/src/mcp/tool-sections.ts:85-275`. The T3
  part is generated from the executor's operation registry
  (`api/src/mcp/tools/coding-sessions.ts:12-46`, `api/src/mcp/tools/t3-catalog.ts:6-16`).
- **The client never sees them.** `tools/list` returns 7 gateway tools: two team
  tools, `nessie_tool_section_list`, `nessie_tool_section_get` and three runners
  `nessie_tool_run_read|write|delete` (`api/src/mcp/server.ts:180-230`, `:270-275`).
  A client finds a section, reads its schemas, then calls a runner with
  `{ name, arguments }` (`docs/standards/paired-agents.md:784-806`). This is a second
  discovery gateway with its own 17-section taxonomy; the in-house one is
  `tool_catalog` with 24 categories (section 4).
- **Few names are shared with the builtins.** 33 of 497 literal `nessie_*` names equal
  `nessie_` plus a builtin id (10 spreadsheet mirrors and the 8 retained-import tools
  raise it to 51 by name). By two-word family (507 MCP names including the spreadsheet
  factory), 34 families appear on both surfaces out of 253 builtin and 175 MCP families. The builtin families with most tools
  (`outcome_job`, `google`, `email_account`, `task_set`) have no MCP tool; the largest
  MCP families (`clients_crm` 35, `clients_channel` 20, `clients_outbox` 19,
  `clients_import` 17, `clients_sms` 17) have no builtin.

### 1.3 Events, triggers, cards, steps, page tools, API apps

| Thing | Count | Where | How counted |
| --- | ---: | --- | --- |
| Catalogue internal events, shipped | 3 | `packages/schemas/src/internal-events.ts:32-36` | entries in the array: `social.page_comment`, `newsletter.activity`, `board.issue_arrived`; one fixture file, `finance-research-requested.ts`, is registered only by tests |
| Realtime events for screens | 44 | `packages/schemas/src/realtime-ws-event-map.ts:14-209` | keys of `WsEventMap` |
| Audit actions | 313 | `packages/schemas/src/audit-actions.ts:5-424` | distinct quoted entries in `AuditActionSchema`; 6 folder-sync actions are imported on top (`executor/packages/protocol/src/executor-folder-sync.ts:416-423`) |
| Agent trigger types | 7 | `packages/schemas/src/lifecycle.ts:85-95` | enum values: `manual`, `scheduled`, `webhook`, `event`, `interval`, `ticket_changed`, `document_changed` |
| Fire sites of catalogue events | 3 | `worker/src/control/newsletter/follow-up.ts:276`, `worker/src/control/board-issue-arrived.ts:24`, `worker/src/control/comms-meta-comments.ts:22` | `fireInternalEvent(` call sites outside tests |
| Card block types | 11 | `packages/schemas/src/agent-card.ts:267-279` | members of `AgentCardBlockSchema`: text, fields, chips, details, diagram, portrait, image, link, input, choice, secret. The standard names 10 and omits `portrait` (`docs/standards/agent-cards.md:16-19`) |
| Workflow step types | 8 | `packages/schemas/src/workflow-graph.ts:1-4` | `agent`, `agent_task`, `classify`, `environment_launch`, `message_send`, `tool`, `tool_call`, `transform` |
| Workflow trigger nodes | 5 | `admin/src/lib/workflow-designer/constants.ts:109-115` | event, interval, manual, scheduled, webhook |
| Workflow tool nodes | 6 | `admin/src/lib/workflow-designer/constants.ts:120-127` | |
| Classifier question kinds | 3 | `packages/schemas/src/workflow-classifier.ts:99`, `:111`, `:126` | `choice`, `yes_no`, `score` |
| Page capability registrations | 20 | `admin/src` | 18 `useSiteAgentCapabilities(` calls and 2 direct calls (`admin/src/components/features/comms/newsletter/builder/NewsletterEditor.tsx:74`, `admin/src/components/features/knowledge/spreadsheet/WorkbookHost.tsx:195`); the number of capabilities inside each was not counted |
| WebMCP website tools | 9 | `api/src/mcp/tools/site-pages.ts:9-17` | titles listed |
| API app operations | 92 | `packages/nessie-apps/apps/*.json` | 17 manifests with `"kind": "api"`; 73 `read`, 17 `write`, 2 `draft` |

The apps folder holds 110 manifests: 70 `connector`, 17 `api`, 14 `builtin`, 5
`first_party`, 4 `product`. Only the 17 `api` ones declare operations.

## 2. Declaration schemas, side by side

### 2.1 Builtin tool (`BuiltinToolDefinition`, `packages/runtime/src/builtin-tools-types.ts:4-131`)

| Field | Line | Set on | What it decides |
| --- | --- | ---: | --- |
| `id`, `summary`, `description`, `label` | 5-8 | all | name; model text; picker text |
| `category` (required) | 15 | all 433 | picker section; effect-ledger membership; catalogue capability; event tool admission |
| `calendarRead` | 23 | 2 | kept for a supervised member's agents |
| `googleCapability`, `microsoftCapability` | 25, 27 | 30, 26 | provider credential checked before the call |
| `parameters` (JSON Schema, required), `inputSchema` (Zod), `deriveParametersFromInputSchema` | 28-32, 123, 125 | all; 55; 1 | arguments; validation |
| `safe` (required) | 33 | 150 true, 224 false, 36 by wrapper | read-only; no ledger row |
| `personalAssistantOnly` | 43 | 100 | only the Personal Assistant's arms |
| `identityDelegatedOnly` | 59 | 16 | narrows the above to the Agent Designer |
| `sharedAgentOnly` | 68 | 35 | the PA is never offered it |
| `projectDelegatedOnly` | 75 | 19 | a granted shared agent may use it in a project conversation |
| `projectOperator` | 87 | 16 | widens the gate by the `project_operator` arm |
| `requiresLiveRequester` | 96 | 36 | no scheduled run may call it |
| `requiresExplicitGrant` | 107 | 69 | off until the agent's policy allows it |
| `requiresPersonalAssistantGrant` | 109 | 0 of 410 (8 retained-import tools set it in their factory) | the PA needs an allow too |
| `requiresApproval` | 117 | 24 | a person approves before the call |
| `outputSchema` | 130 | 9 | validates the handler's output |

Counts are keys present on the 410 literal definitions. `safe` is absent from 36 of
them (26 Microsoft tools and 10 Clients management tools) because a wrapper or a
spread sets it, as it sets `requiresExplicitGrant` and, for the 5 Microsoft tools
wrapped in `write(...)`, `requiresApproval`. A reader of the literal alone
under-counts all three.

### 2.2 MCP server tool (`McpToolDefinition`, `api/src/mcp/tool-context.ts:211-232`)

| Field | Line | What it decides |
| --- | --- | --- |
| `name`, `description`, `title` | 216, 225, 230 | wire name; model text; the client's tool list and approval prompt |
| `effect`: `read`, `write`, `delete` (`McpToolEffect`, `:201`) | 217, 219 | `readOnlyHint`/`destructiveHint` (`api/src/mcp/server.ts:31-34`); which runner may call it (`:230-262`) |
| `openWorld` | 215 | `openWorldHint` |
| `inputSchema` (Zod shape), `outputSchema` | 227, 229 | arguments and result |
| `returnsMcpResult` | 213 | bounded result passes through |
| `run(context, input)` | 231 | the whole behaviour |

There is no category, no scope field and no approval field. The scope a tool needs is
a `requireScope(context.scopes, '<scope>')` call inside its `run` or inside a helper
it calls (`api/src/mcp/scopes.ts:42-49`): 166 call sites under `api/src/mcp`, with 14
distinct literal scope names (`clients_write` and `clients_read` 33 each,
`boards_write` 17). The section's `access` (`api/src/mcp/tool-sections.ts:76-82`) is
the only admission recorded as data, and it is per section, not per tool.

### 2.3 API app operation (`packages/nessie-apps/apps/<slug>.json`, `definition.operations`)

| Field | Present on | What it decides |
| --- | ---: | --- |
| `name`, `title`, `description` | 92 of 92 | identity and text |
| `effect`: `read`, `write`, `draft` | 92 | `write` always asks the person for approval, whatever the agent's policy (`docs/standards/api-apps.md:254-262`); `draft` exists only here |
| `method`, `path` | 92 | the vendor request |
| `input` | 92 | each property says `in: path`, `query` or `body`, with type and bounds |
| `fixed`, `bodyFormat` | 22, 2 | fixed request pieces |

Schema: `ApiAppDefinitionSchema` (`packages/api-apps/src/definition.ts`), described in
`docs/standards/api-apps.md:21-70`. These are vendor operations, not Nessie ones.

### 2.4 Internal event (`InternalEventDefinition`, `packages/schemas/src/internal-event-definition.ts:59-121`)

| Field | Line | What it decides |
| --- | --- | --- |
| `name` (`<area>.<noun_verb>`), `labelKey`, `descriptionKey`, `description` | 65-74 | wire name, admin words, agent words |
| `purpose` | 76 | the run's action context; drains alone |
| `payloadSchema`, `summarySchema`, `summaryTextFields` | 78-82 | what the agent is told; what is stored |
| `scope` (`{ kind, configKey }` or null), `threads` (`fixed` or `per_subject`), `subjectNoun` | 88-90, 100 | which triggers a fire matches; thread per subject |
| `trust`, `toolCategories`, `excludedTools`, `allowedTools` | 101-111 | what an untrusted wake may hold |
| `targetChannel`, `config`, `result`, `oneLivePerScope`, `skipReasons`, `subjectWakeLimits` | 112-120, 98 | where it answers; typed config; a result schema; one responder per scope |

Two hooks are looked up by name in code and are not in the definition: who may
install a trigger and what is rechecked at fire (`:9-11`).

### 2.5 Two more, smaller systems

- **Page capability** (`SiteAgentCapabilityDefinition`, `packages/site-agent-browser/src/capability-registry.ts:2-12`):
  `name`, `description`, `inputSchema`, `annotations` (`readOnlyHint`,
  `untrustedContentHint`, `consequentialHint`), `pageIndependent`, `execute`. Limits per
  screen: 64 definitions, 500 description characters, 8,000 schema bytes, 32,000 in
  total (`packages/site-agent-browser/src/capability-index.ts:45-47`).
- **Operation tables** that already behave like an action registry. `RETAINED_IMPORT_TOOL_OPERATIONS`
  (`executor/packages/protocol/src/retained-import-tools.ts:13-47`) has 8 rows, each with
  `name`, `method`, `service`, `title`, `scope`, `effect`, `retry`, `description`,
  `inputSchema`, `kind`. The builtin definitions and the MCP tools
  (`api/src/mcp/tools/retained-import.ts:7-32`) are derived from it, and the worker
  handler looks its operation up in it by name
  (`packages/executor-manage/src/retained-import-tools.ts:18`).
  The T3 coding-session operations work the same way for grants, MCP tools, catalogue
  entries and page tools (`packages/runtime/src/coding-session-grant-definitions.ts:21-31`).
  Both tables live in the `executor` submodule (`.gitmodules:1-3`), so their history is
  outside this repository's log.

### 2.6 Comparison

| Fact | Builtin | MCP tool | API app op | Internal event | Page capability |
| --- | --- | --- | --- | --- | --- |
| Human title | `label` | `title` | `title` | `labelKey` | none |
| Category or group | `category` (24) | section (17) | none | none | none |
| Effect | `safe` boolean | `effect` 3 values | `effect` 3 values, incl. `draft` | `trust` | 3 booleans |
| Needs a person's approval | `requiresApproval` | not declared | `effect: write` | not declared; the install hook may demand a person behind a trigger's creation (`docs/standards/internal-events.md:170-172`) | annotation only, `consequentialHint` |
| Which agent may hold it | 5 booleans | by scope, in code | none | `toolCategories`, `allowedTools` | none |
| Scope required | none | `requireScope` in `run` | none | `scope.kind` | none |
| Reaches outside | `googleCapability` etc. | `openWorld` | by method | `trust` | `untrustedContentHint` |
| Input schema | JSON and Zod | Zod | closed JSON | Zod | JSON |
| Output schema | optional | optional | none | `summarySchema`, `result` | none |
| Retry rule | none | none | none | `dedupeKey` | none |
| Entity it is about | implied by parameter name | implied | none | `scope.configKey`, `subject` | none |

- **Effect has five vocabularies** for one idea: `safe`; MCP `read|write|delete`; API
  app `read|write|draft`; category membership in `EFFECTFUL_TOOL_CATEGORY_IDS`
  (`packages/schemas/src/tool-categories.ts:396-412`) combined with the approval union
  (`packages/runtime/src/builtin-effect-scope.ts:27-36`); event `safe_only|all`.
- **Category does four jobs.** It is the picker's index
  (`docs/standards/tool-categories.md:8-11`), the effect ledger's membership, the event
  catalogue's admission unit (`packages/schemas/src/internal-event-definition.ts:57`),
  and the catalogue's `capabilityId`, which is the builtin's category
  (`worker/src/run/tool-catalog-adapter.ts:51-68`). Splitting or merging a category
  changes all four.
- **MCP `effect` is not shared with builtin `safe`.** A tool on both surfaces states
  its effect twice, in different vocabularies.
- **Approval is declared in three places:** on the definition; in
  `STRUCTURALLY_APPROVAL_GATED_TOOL_IDS`, which is derived from a hand-kept list of 13
  definition arrays (`packages/runtime/src/builtin-approval-gates.ts:27-45`); and in
  policy data read by `evaluateToolInvokePolicy`
  (`worker/src/run/execute/tool-authorization.ts:305`).
- **Approval has no MCP counterpart.** `nessie_doc_publish` opens the same approval as
  `kb_publish_request`, but by a call in its body
  (`docs/standards/paired-agents.md:89-91`), not by a field.
- **Workflow step types are listed twice by hand.** The 8 ids are written in
  `packages/schemas/src/workflow-graph.ts:2-4` and again in
  `admin/src/lib/workflow-designer/constants.ts:98-107`, whose comment points at a
  `WORKFLOW_STEP_TYPES` in `api/src/services/workflow-validation.ts` that no longer
  exists under that name. The 6 tool nodes are mirrored the same way
  (`constants.ts:120-127` against `packages/runtime/src/builtin-tools.ts:490-492`).

## 3. One capability, several surfaces

The rule is one shared function called by the route, the MCP tool and the builtin
(`api/src/mcp/tool-context.ts:27-33`). Sampled capabilities, traced from each surface
to the function it awaits:

| Capability | Shared function | HTTP route | MCP tool | Builtin | Argument schema |
| --- | --- | --- | --- | --- | --- |
| Add a ticket comment | `createTaskComment`, `packages/team-admin/src/task-comments.ts:243` | `POST /api/tasks/:taskId/comments`, `api/src/routes/task-comments.ts:61` | `nessie_task_comment_add`, `api/src/mcp/tools/task-activity.ts:155` | `ticket_comment_add`, `worker/src/run/pa-tools/ticket-comments.ts:187` | three: contract, MCP Zod (reuses `CommentBodySchema`), JSON `parameters` plus a handler Zod |
| Create a ticket | `createProjectTask`, `packages/team-admin/src/project-tasks.ts:181` | `POST /api/tasks`, `api/src/routes/tasks.ts:278` (through `createHumanTask`, `api/src/services/tasks.ts:350-353`) | `nessie_task_create`, `api/src/mcp/tools/boards.ts:324` (same adapter) | `ticket_create`, `worker/src/run/pa-tools/tickets.ts:218` | four: `packages/runtime/src/builtin-ticket-tools.ts:104`, `worker/src/run/pa-tools/tickets.ts:187`, `api/src/mcp/tools/boards.ts:324-347`, `api/src/contracts/tasks-board.ts:36` |
| Move a ticket | `moveProjectTaskToColumn`, `packages/team-admin/src/project-task-move.ts:113` | `api/src/routes/tasks.ts:413` | `nessie_task_move`, `api/src/mcp/tools/boards.ts:455` | `ticket_move`, `worker/src/run/pa-tools/tickets.ts:421` | not compared |
| Create a label | `createBoardLabel`, `packages/team-admin/src/task-labels.ts:121` | `POST /api/projects/:projectId/boards/:boardId/labels`, `api/src/routes/task-labels.ts:66` | `nessie_label_create`, `api/src/mcp/tools/labels.ts:106` | `ticket_label_create`, `worker/src/run/pa-tools/ticket-labels.ts:131` | not compared |
| Add a board column | `createBoardColumn`, `packages/team-admin/src/board-structure.ts:385` | `POST /api/projects/:projectId/boards/:boardId/columns`, `api/src/routes/boards.ts:258` | **none** (the MCP server has `nessie_board_get` and `nessie_board_list` only) | `ticket_board_column_create`, `worker/src/run/pa-tools/project-operator-tools.ts:86` | not compared |
| Write table rows | `runTableTool`, `@nessie/team-data/tools` | not through it | `api/src/mcp/tools/tables.ts:62-65` | `worker/src/run/pa-tools/table-tools.ts:59-67` | shared Zod shapes in `@nessie/schemas`, parsed by `parseTableToolCall`; the MCP mirror still restates its input (`api/src/mcp/tools/tables.ts:36-43`) |
| Read a document | provider and access predicates | `GET /api/knowledge-base/pages/:pageId`, `api/src/routes/knowledge-page-reads.ts:176` | `nessie_doc_get`, `api/src/mcp/tools/documents.ts:185` (`openMcpDocument`, `:194`) | `kb_page_read` (`openReadablePage`, `worker/src/run/pa-tools/knowledge.ts:233`) | three compositions; whether they converge on one function is UNCONFIRMED |
| Reply to a customer | `sendHumanCommsReply` | `api/src/routes/customer-comms-replies.ts:115` | `nessie_clients_reply_send`, `api/src/mcp/tools/clients-send.ts:109` | `clients_reply`; its handler was not traced to that function | not compared |
| Create a CRM record | CRM service through `withCrm` | not traced | `nessie_clients_crm_record_create`, `api/src/mcp/tools/clients-crm.ts:94` | `clients_crm_record_write`, one tool with an `action` union (`packages/runtime/src/builtin-clients-management-tools.ts:12-16`) | not compared |
| Create a calendar event | different stores | not traced | `nessie_calendar_event_create`, `api/src/mcp/tools/nessie-calendars.ts:103` (Nessie calendars) | `calendar_event_create`, `packages/runtime/src/builtin-google-calendar-tools.ts:98` (Google) | same verb name, two backings |
| Create an agent trigger | `createAgentTrigger`, `packages/team-admin/src/trigger-create.ts:112` | `POST /api/agents/:agentId/triggers`, `api/src/routes/triggers.ts:80` (through `createAgentTriggerAsPerson`, `api/src/services/agent-trigger-writes.ts:84`, which calls it at `:141`) | `nessie_agent_trigger_create`, `api/src/mcp/tools/agent-triggers.ts:63` (same wrapper, `:77`) | `agent_trigger_create`, `worker/src/run/pa-tools/provisioning.ts:362` | not compared |
| Create an agent | `createAgentRecord`, `packages/team-admin/src/agent-create.ts:250` | `POST /api/agents`, `api/src/routes/agent-creation-routes.ts:27` (`runtime.create`, `:215`) | `nessie_agent_create`, `api/src/mcp/tools/agents.ts:197` (`runtime.create`, `:215`) | `agent_create`, `worker/src/run/pa-tools/provisioning.ts:263` | not compared |
| Create a newsletter campaign | `createCampaign` | `api/src/routes/comms/newsletter.ts:67` | `nessie_newsletter_campaign_create`, `api/src/mcp/tools/clients-newsletter.ts:69` | `newsletter_campaign_create`; handler not traced | not compared |
| Add a ticket file | `linkTaskAttachments`, `packages/team-admin/src/task-attachments.ts:270` | `POST /api/tasks/:taskId/attachments`, `api/src/routes/task-attachments.ts:51` | `nessie_task_attachment_add`, `api/src/mcp/tools/task-activity.ts:268` | `ticket_attachment_add`, `worker/src/run/pa-tools/ticket-attachments.ts` | not compared |
| Send a channel message | `createThreadMessage` and `deliverCreatedMessage` | not traced | `nessie_channels_message_send`, `api/src/mcp/tools/channels-inbox.ts:305` | `send_message`, `packages/runtime/src/builtin-tools.ts:195-239` | not compared |
| Save a cash record | `saveFinanceCash`, `api/src/services/finance-cash/service.ts` | not traced | `nessie_finance_cash_save`, `api/src/mcp/tools/finance-cash.ts:92` | **none** | not compared |

Note on the last row: no builtin id names a finance record. Of the 407 resolved ids
the only one that mentions finance is `mail_send_to_finance`, which sends mail.
`TOOL_CATEGORIES` has no finance category (`packages/schemas/src/tool-categories.ts:19-364`);
the 78 Finance tools are an MCP section (`api/src/mcp/tool-sections.ts:158-164`).

- **Page tools were not traced per capability.** Page capabilities are registered per
  screen through `useSiteAgentCapabilities` (section 1.3) and are not linked to builtin
  or MCP ids, so the column cannot be filled without reading each of the 20 sites.
- **The shared function holds for tickets, triggers and agents**, through a thin
  adapter on the API side. It is not checked by anything: no field on a tool names the
  function or the route it mirrors.
- **Argument schemas are re-declared per surface.** Ticket create is declared four
  times, and they already disagree: the builtin takes `parentTicketId`, `boardId`,
  `assigneeUserId` and `assigneeAgentId` (`packages/runtime/src/builtin-ticket-tools.ts:104`);
  the MCP tool takes `parentTaskId` and none of the other four
  (`api/src/mcp/tools/boards.ts:324-347`).
- **Tables and retained import are the exceptions** where one table feeds every surface.
- **Gaps in both directions:** a builtin with no MCP tool (board column), an MCP
  family with no builtin (Finance, most of Clients).

## 4. Discovery and prompt cost

**How `tool_catalog` works** (`packages/runtime/src/tool-catalog.ts`):

- One gateway tool with five actions: `list`, `open`, `search`, `load`, `release` (`:129`).
- The prompt always carries a directory of capability ids and briefs
  (`:218-220`, `:272-290`). The 24 category briefs total 4,283 characters (average 178,
  longest 297), measured from the string literals in `packages/schemas/src/tool-categories.ts`.
  Past 24,000 bytes briefs shorten to 120 characters, then to ids (`:83`, `:277-289`).
- `open` pages a capability's operations, groups and references, each guide cut into
  1,500-byte parts (`:87`). Results are capped at 8,000 bytes (`:81`).
- `search` is literal matching over the tool name plus summary (2 points) and the
  description (1 point); the query is at most 240 characters and a page holds at most
  20 operations (`packages/runtime/src/tool-catalog-search.ts:16-71`).
- `load` takes exact ids or a group. Loaded schemas share a room of a quarter of the
  model's context window, 16,000 tokens for a 64k window
  (`packages/runtime/src/tool-catalog-room.ts:19-25`). A full room releases the least
  recently used operation; nothing is refused (`:44-78`).
- One guide per category, built from its `operatingGuide` (`worker/src/run/tool-catalog-adapter.ts:264-270`).
  The 24 guides total 18,317 characters; 23 are offered this way and `web` has its
  own (`:265`). Guides are `reference` entries: instructions reached by `open`,
  never schemas to load (`docs/standards/personal-assistant-tools.md:825-826`).

**Always in the prompt, or loaded at start** (`worker/src/run/execute/agent-loop.ts:67-101`,
`packages/runtime/src/tool-catalog.ts:76-77`): `tool_catalog`, `capability_use` (main
agent only), `context_view`, four scheduling tools (`packages/runtime/src/builtin-schedule-tools.ts:204-206`),
`system_tool_feedback`, `memory_search` when held (`worker/src/run/tool-catalog-adapter.ts:311`),
`memory_read` with a procedure index, any computer operation the person launched, and
`create_goal` on an explicit request. That is the "eight initial declarations" the
plans count (`docs/plans/2026-11-25-tool-discovery-recovery.md:43`). Every other
builtin, every MCP and computer operation is behind the gateway.

**Size of what is behind it.** The 410 literal builtin definitions carry 139,728
characters of description and 197,053 characters of parameter schema text. At 4
characters per token, the estimate `descriptorTokens` uses (`tool-catalog-room.ts:7-9`),
that is about 86,000 tokens for the source text as written, against a default room of
16,000. The median tool is about 161 tokens and the largest about 1,400 (`card_post`).
This is an estimate from raw source; minified JSON would be smaller.

**Prompt cache.** The tool list sits ahead of the conversation, so every `load` or
`release` voids the provider's cached prefix. The code says so and sizes the room for
it (`tool-catalog-room.ts:11-18`); the standard repeats it
(`docs/standards/personal-assistant-tools.md:780-782`). The snapshot's revision is a
fingerprint of the gateway, all operations and guides, plus the active set
(`tool-catalog.ts:185-186`, `:217`), so any change to the gateway, an operation, a
guide or the active set changes it.

**Recorded measurements.**

| Measurement | Value | Source |
| --- | --- | --- |
| Largest fresh matched request after shortening instructions | 4,971 tokens (Strata) | `docs/plans/2026-11-24-tool-routing-evaluation.md:5` |
| Main-model requests for 21 correct outcomes | 38 (shortened) against 40 (original) | same |
| Relevant source reached | 23 of 24 chats, Strata and Inkling | `docs/plans/2026-11-25-tool-discovery-recovery.md:3` |
| Supported answers by the deadline | 22 (Strata), 17 (Inkling) | same |
| Targets loaded in a 120-operation catalogue, within four requests | 12 of 12 (Inkling), 10 (Strata) | same |
| Skill index size | up to 8,000 characters; budget test above 5,000 tokens | same, `:15` |
| 16 search words | 36 tokens on a matched request | same, `:55` |
| Opening request with three published skills | 3,723 (persona variant) against 5,395 (current prompt) tokens | same |
| Discovery budget | four requests primary, eight for recovery | same, `:33` |

The same document records the cost of naming things: the parent kept searching for 87
seconds after a helper had delivered the answer (`:49`), and Strata "listed the
programme, opened two pages, then searched" where a literal replay ranked the
operation first (`:29`).

## 5. Objects of verbs

- **No uniform reference.** Tools name the thing they act on through a parameter whose
  name joins a noun and `Id`. Across the 392 builtin tools with literal parameters
  there are 474 distinct parameter names, 126 of them id-like.
- **The same thing has several names.**

| Kind of thing | Parameter names (tools using it) |
| --- | --- |
| ticket | `ticketId` (17), `taskId` (7), `id` (6), `parentTicketId` (3) |
| document page | `pageId` (15), `documentIds` (6) |
| channel | `channelId` (18), `targetChannelId` (2) |
| thread | `threadId` (16), `threadIds` (3), `targetThreadId` (2); a conversation is `conversationId` (9) |
| person | `userId` (1), `targetUserId` (1), `personId` (2), `assigneeUserId` (4) |
| mail account | `accountId` (26) |

  Counted from the top-level keys of each literal `properties` object; 12 tools whose
  parameters derive from a Zod schema and the 23 factory-made tools are not included.
  The MCP surface prefers the other word: `nessie_task_*` takes `taskId`
  (`api/src/mcp/tools/boards.ts:471`).
- **A link is a second, composite reference.** `buildNessieResourcePath`
  (`packages/schemas/src/resource-links.ts:6-37`) knows 16 kinds: agent, executor,
  terminal, trigger, task_set, channel, conversation, message, project, board, ticket,
  dashboard, space, document, app, connection. Seven of them need a parent id as well:
  a ticket needs `projectId`, a document `spaceId`, a conversation `channelId`
  (`:16-30`). So an id alone does not address a ticket or a document.
- **Tools fill the gap by hand.** `nessie_link` formats a link "when that result has no
  link" and tells the model which extra ids each kind needs
  (`packages/runtime/src/builtin-navigation-tools.ts:51-74`).
  `buildNessieResourcePath` itself is called from 7 non-test sites.
- **Results are free text.** A builtin hands the agent one `outputPreview` string
  (`worker/src/run/tool-types.ts:35-49`). Search tools return "a `link=` path" that the
  model is told to quote (`packages/runtime/src/builtin-tools.ts:131`, `:155`). What
  links a result to the next tool is prose in a description, for example "Take the
  boardId from ticket_board_read" (`packages/runtime/src/builtin-project-operator-tools.ts:111`).
- **Refusal shapes differ by surface.** MCP tools return `{ error }` objects or a bare
  sentence (`TASK_NOT_REACHABLE`, `api/src/mcp/tools/boards.ts:53-54`); builtins return
  a wrapped preview.
- **What a write may touch is restated in code.** The triage event's containment knows
  that `ticket_update`, `ticket_move` and `ticket_comment_add` take `ticketId`, and
  that only `ticketId`, `labelIds` and `priority` may be set
  (`worker/src/run/execute/board-issue-triage-scope.ts:10-18`).

## 6. Events and triggers

**The catalogue.** Three shipped entries, one file each under `packages/schemas/src/internal-events/`:

| Event | Scope kind and key | Threads | Trust | Tools a wake holds | Fired at |
| --- | --- | --- | --- | --- | --- |
| `social.page_comment` | `comms_endpoint`, `endpointId` | per subject (post) | untrusted | `social` all, `knowledge` safe only; `document_read` excluded | `worker/src/control/comms-meta-comments.ts:22` |
| `newsletter.activity` | none (organisation-wide) | per subject (campaign) | trusted | none declared | `worker/src/control/newsletter/follow-up.ts:276` |
| `board.issue_arrived` | `board_source`, `sourceId` | per subject (issue) | untrusted | 8 named ticket tools | `worker/src/control/board-issue-arrived.ts:24` |

Fields from the entry files: `packages/schemas/src/internal-events/social-page-comment.ts:72-95`,
`packages/schemas/src/internal-events/newsletter-activity.ts:110-130`,
`packages/schemas/src/internal-events/board-issue-arrived.ts:29-45`.

- **A payload references entities by bare ids.** `board.issue_arrived` carries
  `{ taskId, sourceId, createdAt }` (`packages/schemas/src/internal-events/board-issue-arrived.ts:11-13`);
  `social.page_comment` carries `endpointId`, `postId`, `commentId`, `parentCommentId`
  (`packages/schemas/src/internal-events/social-page-comment.ts:38-45`); `newsletter.activity` nests `campaign: { id, name,
  subject, list }` (`packages/schemas/src/internal-events/newsletter-activity.ts:48-55`). A payload over 16,384 bytes throws
  (`docs/standards/internal-events.md:90-94`).
- **The subject is a string key with a noun.** `subjectNoun` is "post", "campaign" or
  "issue" and the scope kind is a closed enum of three (`internal-event-definition.ts:25`).
  A new scope kind is a migration and a resolver (`:20-24`).
- **Scope is a closed enum of three.** `organization`, `comms_endpoint` and
  `board_source`; `newsletter.activity` is organisation-wide (`scope: null`,
  `packages/schemas/src/internal-events/newsletter-activity.ts:109`) and trusted, so
  no category limits what its wake holds.

**Trigger kinds.** Seven (`packages/schemas/src/lifecycle.ts:85-95`). Visibility is
derived, not stored: a trigger is private exactly when it carries the person its runs
act as (`docs/standards/trigger-visibility.md:21-39`). A person chooses for five kinds;
`ticket_changed`, `document_changed` and catalogue events are always team-wide (`:55-74`).

**Three event vocabularies, three conventions, no mapping.**

| Registry | Count | Name shape | Consumer |
| --- | ---: | --- | --- |
| Internal event catalogue | 3 | `<area>.<noun_verb>` | wakes an agent |
| `WsEventMap` | 44 | `<noun>.<state>` (`task.updated`, `approval.resolved`) | refreshes a screen |
| `AuditActionSchema` | 313 | `<noun>.<verb_past>` (`channel.deleted`, `comms.crm.record_created`) | audit log |

**What fires no catalogue event.** By construction everything except the three: ticket
created, changed or closed; document saved or published; a message posted; an agent
created or a run finished; an approval decided; a CRM record changed; a cash record
saved. Each has at most a screen event, an audit action or a trigger path of its
own. Screen events: `task.updated`, `message.new`, `agent.updated`,
`approval.resolved`, `comms.updated` (`packages/schemas/src/realtime-ws-event-map.ts:14-209`).
Audit actions: `agent.created`, `approval.approved`, `channel.deleted`,
`comms.crm.record_created` (`packages/schemas/src/audit-actions.ts:5-424`). Own
trigger paths: `ticket_changed`, `document_changed`, email triggers, CRM record
watches on `CommsCrmRecordWatch` (`api/prisma/schema.prisma:19001`). These carry ids
but no type a tool parameter could be matched against: `task.updated` carries
`taskId` and `status` (`packages/schemas/src/realtime-ws-event-map.ts:64`), and
nothing ties the audit action `channel.deleted` to the tools that take a `channelId`.

**Not covered:** watches (`docs/standards/crm-record-watches.md`,
`docs/standards/rolling-watch-status.md`), and whether an Email received trigger is an
`AgentTrigger` row of an existing type (UNCONFIRMED; the type enum has no email value
and the permission tables are separate, `api/prisma/schema.prisma:12066`, `:12076`).

## 7. Authority

| Question | Where it is encoded | Readable as data? |
| --- | --- | --- |
| Who may call this builtin | five booleans on the definition (`packages/runtime/src/builtin-tools-types.ts:43-96`), evaluated by `isSharedAgentToolEligible` and `isPersonalAssistantToolEligible` (`packages/schemas/src/agent-tool-eligibility.ts:2-25`) | yes |
| Who may call this MCP tool | `requireScope` inside `run` (166 call sites) plus the section's `access` | no, except section access |
| Does it need an explicit grant | `requiresExplicitGrant`; per-agent `toolPolicy` | yes |
| Must a person approve | `requiresApproval`; the 13-array union in `packages/runtime/src/builtin-approval-gates.ts:27-45`; two conditional ids (`:54`); policy rules (`worker/src/run/execute/tool-authorization.ts:305`); `reviewMode === 'auto'` (`:419`) | partly |
| Which route does it mirror | nothing: no field on either definition names a route or a function | no |
| What may a wake of this event hold | `toolCategories`, `allowedTools`, `excludedTools` | yes |
| What may that wake change | hand-written per event: `worker/src/run/execute/board-issue-triage-scope.ts:10-18`, `worker/src/run/execute/board-research-confinement.ts` (25 tool ids), `worker/src/run/execute/run-tool-confinement.ts` | no |
| Which tools a worker kind may hold | hand-kept id sets: `INLINE_WORKER_DENIED_TOOL_IDS` (24 ids, `worker/src/run/inline-worker-policy.ts:4-12`), `PA_PRESENCE_PRIVATE_READ_TOOL_IDS`, `SUBTASK_CHILD_DENIED_TOOL_IDS` (`worker/src/run/tool-policy.ts:30`, `:87`) | no |
| Person-only steps over MCP | the `clients_send` scope, 7 call sites; prose in the server instructions (`api/src/mcp/server.ts:141-144`); a call inside `nessie_doc_publish` | no |

- **Authorization is one 473-line function with named exceptions.**
  `authorizeToolExecution` branches on `email_send`, `system_tool_feedback`,
  `kelpie_browser`, `kelpie_collect`, `adgoes_deploy_paused_ad`, `gmail_draft_send`,
  `m365_send`, and on `ticket_comment_add` for a private agent
  (`worker/src/run/execute/tool-authorization.ts:132`, `:149`, `:179`, `:272-295`).
- **Tool ids are quoted by name all over the code.** Of 233 builtin ids with a literal
  name, 227 are quoted outside their definition: median 4 files, mean 5.9, maximum 38
  (`web_search`, `kb_search`). 53 non-test `.ts` files quote at least 5 distinct ids,
  21 quote at least 10. The largest: `worker/src/run/tools.ts` (57),
  `worker/src/run/tool-policy.ts` (37), `api/src/services/platform-skill-seed-data.ts` (37),
  `packages/schemas/src/task-checklists.ts` (27), `worker/src/run/execute/board-research-confinement.ts` (25),
  `packages/team-admin/src/global-agent-blueprints.ts` (25).
- **Dispatch is by name too.** The worker routes a builtin through `switch` statements:
  66 cases in `worker/src/run/tools.ts`, 58 in `worker/src/run/mail-tool-dispatch.ts`, 21 in
  `worker/src/run/kb-tool-dispatch.ts`, 19 in `worker/src/run/ticket-tool-dispatch.ts`, plus a map in
  `worker/src/run/pa-tools/tickets.ts:544`.
- **A definition cannot be read as a whole.** Category, flags and schemas are data;
  the scope, the route, the handler, the approval exceptions and the confinement are
  code reached by name.

## 8. Fan-out evidence

### 8.1 Adding one event: `board.issue_arrived`, commit `1e4e1fbae4` (2026-11-10)

74 files, +1,000 −57. The commit also lets a project operator manage its own
triggers; those files are marked "bundled". Paths are relative to the repository
root; `{a,b}` shares the directory written before it.

| Kind | Files |
| --- | --- |
| Event definition (4) | `packages/schemas/src/internal-events/board-issue-arrived.ts` (50 lines); `packages/schemas/src/{internal-events.ts,internal-event-definition.ts,index.ts}` |
| Install and fire hooks (14) | `packages/team-admin/src/{board-issue-arrived-install.ts (30),internal-event-install-hooks.ts,internal-event-scope.ts,trigger-internal-event-config.ts,task-event-dispatch.ts,board-lifecycle.ts,board-source-apply.ts,board-source-apply-events.ts,board-source-structure.ts,agent-designer-prompt.ts}`; `worker/src/control/{board-issue-arrived.ts (28),board-issue-arrived-hooks.ts (52),internal-event-hooks.ts}`; `worker/src/worker-subscriptions-integrations.ts` |
| Run confinement (7) | `worker/src/run/execute/{board-issue-triage-scope.ts (56),run-tool-confinement.ts,run-tool-admission.ts,internal-event-run-setup.ts,builtin-runtime-context.ts,private-conversation-write-gate.ts}`; `worker/src/run/tool-types.ts` |
| Database (1) | `api/prisma/migrations/20261110143000_board_issue_arrived_scope/migration.sql`, a new scope kind; since folded into `api/prisma/migrations/20261208140000_squashed_baseline/migration.sql` |
| Admin (6) | `admin/src/components/features/triggers/{BoardIssueSourceFact.tsx,TriggerEditorDialog.tsx,internal-event-facts.ts,internal-event-forms/BoardIssueArrivedForm.tsx (50),internal-event-forms/InternalEventInstructionsField.tsx,internal-event-forms/index.ts}` |
| Locales (8) | `admin/src/i18n/locales/{cs,de,en-GB,en-US,es,fr,it}/triggers.json`; `web/src/i18n/locales/en-gb/boardSourcesGuide.json` |
| Docs and notes (7) | `AGENTS.md`; `docs/standards/{internal-events.md,personal-assistant-tools.md}`; `docs/testing/{focused-gates.md,github-board-sources.md}`; `web/src/pages/board-sources-guide.tsx`; `admin/release-notes/2026/11/2026-11-10-github-issue-triage.json` |
| Tests (9) | `worker/test/db/board-issue-triage.test.ts` (103); `worker/src/run/execute/{board-issue-triage-scope.test.ts,operator-write-gate.test.ts}`; `packages/team-admin/test/task-event-origin-db.test.ts`; `admin/test/internal-event-form.test.tsx`; `admin/e2e/agent-triggers/{fixture.tsx,internal-events.tsx,issue-triage-run.mjs,run.mjs}` |
| Package manifests (5) | `{api,packages/schemas,packages/team-admin,worker}/package.json`; `turbo.json` |
| Bundled: operator's own triggers (13) | `worker/src/run/pa-tools/{own-trigger-scope.ts (41),agent-lifecycle.ts,project-operator.ts,provisioning.ts,provisioning-structure.ts,provisioning-operator-trigger.ts,ticket-member.ts}`; `worker/src/run/{project-operator-admission.ts,project-operator-admission.test.ts}`; `packages/runtime/src/{builtin-agent-lifecycle-tools.ts,builtin-agent-tools.ts}`; `worker/test/db/{project-operator-fixture.ts,project-operator.test.ts}` |

The typed part, the definition, is 50 lines of the thousand.

### 8.2 Adding eight tools on two surfaces: retained import, commit `0d72be8d2f` (2026-11-08)

20 files, +360 −14, to expose 8 operations on the builtin and the MCP surface. The
operation table itself (`executor/packages/protocol/src/retained-import-tools.ts`) is
in the `executor` submodule (`.gitmodules:1-3`), whose history is outside this
repository's log.

| Kind | Files |
| --- | --- |
| Builtin adapter (2) | `packages/executor-manage/src/{retained-import-tools.ts (74),index.ts}` |
| Builtin (3) | `packages/runtime/src/{builtin-retained-import-tools.ts (12),builtin-tools.ts (+2),builtin-tools-types.ts (+2)}` |
| MCP (2) | `api/src/mcp/tools/retained-import.ts` (19); `api/src/mcp/server.ts` (+2) |
| Worker (2) | `worker/src/run/pa-tools/{retained-import.ts (24),executor-dispatch.ts (+5)}` |
| Eligibility (1) | `packages/schemas/src/agent-tool-eligibility.ts` |
| Docs (4) | `AGENTS.md`; `docs/standards/paired-agents.md`; `docs/plans/2026-11-07-t3-coding-sessions/mcp-tools.md`; `docs/testing/focused-gates.md` |
| Tests (3) | `api/test/mcp-retained-import-tools.test.ts`; `packages/executor-manage/test/retained-import-tools.test.ts`; `worker/src/run/retained-import-tools.test.ts` |
| Package manifests (3) | `{api,packages/executor-manage,worker}/package.json` |

- **The registry-shaped table is why this one is small.** One table produced the builtin
  definitions, the MCP tools and the handler lookup; no admin screen, locale file or
  migration was touched.
- **The event cost more because an event is not only a type.** It brings a scope kind,
  a form, seven locales, a hand-written confinement and hook tables.
- **Not measured:** adding a builtin that also needs an admin control and locale text
  (a new category or picker entry), and adding a Clients MCP tool with its UI twin.

## 9. What this implies

- **One row per action type** with the fields that are data today: id, names, category,
  effect, the five agent-kind booleans, `requiresApproval`, `requiresExplicitGrant`,
  input and output schema. `RETAINED_IMPORT_TOOL_OPERATIONS` is the existing shape to
  copy.
- **Derive the builtin definition, the MCP `McpToolDefinition` and the catalogue entry
  from that row.** The three declare the same summary, effect and schema today in
  different vocabularies (section 2.6).
- **Put the scope the MCP surface needs on the row.** It is now 166 `requireScope`
  calls that no registry can read.
- **Name the object type and the id parameter on the row.** Then `ticketId` against
  `taskId` is a schema decision, not an accident, and a containment such as
  `board-issue-triage-scope.ts` can be derived instead of hand-written.
- **Split category into the jobs it does.** The picker's index, the ledger's
  membership, the catalogue's capability and an event's admission unit are four
  questions; 24 buckets of 2 to 70 tools serve all four at once, and the standard's
  own count is stale.
- **Keep the MCP section list and the catalogue capability list from one source.**
  They are two taxonomies (17 and 24 groups) over overlapping operations.
- **Make `InternalEventDefinition` the event half of the registry.** It already has
  scope, trust, tools, config and a result schema; the missing part is entries. Three
  shipped events against 44 screen events and 313 audit actions is the gap.
- **Map screen events and audit actions to event types.** `task.updated`, the audit
  `channel.deleted` and a future `channel.deleted` event describe one fact in three
  vocabularies.
- **Give every entity one reference that carries its parents.** `buildNessieResourcePath`
  already shows that a ticket needs `projectId` and a document `spaceId`; a
  `{ type, id, parents }` reference would replace the 126 id parameter names and the
  `nessie_link` patch.
- **Return typed references from tools, and let the catalogue search by object type.**
  The recorded failures are open-list-open-search walks; the catalogue has no
  object-type dimension and finds a ticket tool only when the word appears in its
  name or text.
- **Declare approval once.** The row, the 13-array union, the policy rules and the named
  exceptions in `authorizeToolExecution` are four places for one question.
- **Size the catalogue by what a run needs, not by a quarter of the window.** With about
  86,000 tokens of builtin text and a 16,000-token room, a run loads schemas for most
  tasks, and each load voids the cached prefix.
- **Expect the fan-out to drop to the shape of 8.2** (operation, handler, tests, docs)
  for a verb, and stay higher for an event that needs a scope kind, a form or locales.
- **Verify first with a print of the registries** (`SYSTEM_TOOL_DEFINITIONS.length`,
  `nessieMcpTools().length`, `internalEvents().length`) on a built checkout; the counts
  here are static.

## Not covered

- `packages/mcp-manage` beyond what `docs/standards/tool-categories.md:83-94` and
  `docs/standards/deepcrm.md:37-47` say about `_meta` groups and access classes.
- The Agent Designer's discovery catalogue and `agent_design_discover`.
- `worker/src/evaluation/tool-groups/**` (`worker/src/tool-groups.ts` is a re-export of
  an evaluation harness) beyond confirming it exports no handlers.
- Result shapes per category beyond section 5, and error-code vocabularies.
- The internals of watches, email triggers, document triggers and ticket triggers.
- Argument-schema comparison for the capabilities marked "not compared" in section 3.
- Runtime values: nothing was executed, so every count is from source text.

## Verification (2026-12-10)

An independent pass re-read this report against the code, the standards and the cited sources. About 85 claims checked: 52 confirmed, 8 wrong, 17 imprecise, 8 not reproducible. Of 227 citations, one is out of range. The commit statistics, the event, audit and trigger counts, the 13 approval arrays, the 166 `requireScope` calls and the `buildNessieResourcePath` figures are confirmed.

- Lines 17, 35: a recount gives 407 literal builtin definitions, about 430 with factory-made tools, at or just outside the stated tolerance for "about 433".
- Line 60 and the section table: 497 literal MCP names and the 78 Finance tools reproduce. The 567 total and the People, Campaigns and Phone section counts depend on templated names and were not reproduced.
- Lines 101–102: wrong. `clients_crm` has builtins (`clients_crm_read`, `clients_crm_record_write`, `clients_crm_schema_write`, `clients_crm_watch` and others in `packages/runtime/src/builtin-clients-management-tools.ts:24-137`), as do Clients outreach, templates and email accounts.
- Line 158: in `McpToolDefinition` the description is at line 216, the title at 225 and the name at 230; the table also omits `effectForInput` (line 219).
- Line 280: wrong. The agent-create route calls `createAgentForPerson` at `api/src/routes/agent-creation-routes.ts:66`; `runtime.create` is the MCP path.
- Lines 298–301: wrong in part. The MCP ticket-create tool does take `boardId`. It lacks only `assigneeUserId` and `assigneeAgentId`, and names the parent `parentTaskId` (`api/src/mcp/tools/boards.ts:334-346`).
- Lines 313, 325: the 24 category briefs total 3,967 characters (not 4,283) and the guides 17,675 (not 18,317).
- Line 323: a selection larger than the schema room is partly left out with `schema_too_large`, and pinned operations are never released, so "nothing is refused" is too strong.
- Lines 338–342: the character totals were not reproduced; plain arithmetic gives about 84,000 tokens rather than 86,000.
- Lines 367–368: wrong. The helper delivered after 87 seconds; the parent kept searching past the 150-second deadline (`docs/plans/2026-11-25-tool-discovery-recovery.md:49`).
- Lines 379–387: `ticketId` 17, `taskId` 7, `id` 6 and `channelId` 18 reproduce. The `pageId`, `threadId` and `accountId` counts and the 474 and 126 totals did not (108–135 id-like names depending on method).
- Lines 407–408: `TASK_NOT_REACHABLE` is defined at `api/src/mcp/tools/boards.ts:56`.
- Line 485: `BOARD_RESEARCH_BUILTIN_TOOL_IDS` lists 29 ids, not 25.
- Line 489: `authorizeToolExecution` is about 405 lines inside a 473-line file.
- Section 1.3: counting the six imported folder-sync actions, there are 319 distinct audit action names.
