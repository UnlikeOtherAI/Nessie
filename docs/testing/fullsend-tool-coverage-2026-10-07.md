# Full Send production tool coverage — 7 October 2026

Source inventory at `b8e134eadabd454e4b083e5bbc7d1b4d7ba1bf74`. This is the initial coverage baseline, not evidence that a production tool worked. Rows started `NOT_RUN`; record the run, tool receipt and persisted result before changing a status. `PASS_SETUP` means the specific setup operation passed, not that its entire feature family passed. `PARTIAL` preserves remaining coverage or a witnessed failure. The production deploy revision and model route must be recorded separately.

## Inventory boundaries and discovery

The static system registry now contains **265 entries: 260 conversational built-ins, four workflow-only tools, and one non-callable capability grant** across 21 categories. The table has **266 rows** because it also includes `tool_catalog`, the initially exposed discovery gateway. The two additions since the original 7 October inventory are current-thread `list_check_back_ins` and exact-ID `cancel_check_back_in`. A fresh catalog has no active operations; a resumed run may restore previously loaded operations. Built-ins, connected MCP apps, DeepCRM and permitted computer operations enter the same scoped directory. Opening/loading does not grant authority.

Each built-in below is deferred behind `tool_catalog`: list capabilities, open its named category, inspect all pages, then load the exact operation. Schema selection is bounded to 24,000 bytes / 6,000 estimated tokens, with at most 20 operation IDs per load call; release operations when necessary. Connected apps add runtime names and groups, so a static source list alone cannot close the complete production inventory.

Actual availability also depends on the organisation registry, agent policy, selected team, live requester, private audience, account grants, provider setup, and run role. PA means Personal Assistant; Designer means an identity-delegated built-in specialist. A configured permission is not proof of remote access. Capability guides and `project_operator` are not callable operations. The PA About count is a role-specific projection, not this static union.

The [production app inventory](fullsend-apps-evidence-2026-10-07.md) separately records 67 Linear and 142 KiloSupport names exposed by their existing connections. DeepCRM advertises 75 capabilities but FullSend has not selected it as the team's CRM, and GitLab has no available catalogue after its connection error. None of these counts is execution proof or a reason to call unrelated live-customer operations.

User prompts must describe ordinary work and must not mention tool names, schemas, discovery actions or API routes. The orchestrator alone authors or revises prompts. Record the first unassisted result and any subsequent ordinary clarification separately. Do not count a coached tool invocation as discoverability success.

Primary acceptance is whether the agent selects useful capabilities itself:
give it a substantial business job, then observe task creation, missing-input
collection, progress and evidence without naming the desired mechanism. The
[fixed baseline requests](fullsend-production-evaluation-2026-10-07/checklist.md#primary-acceptance-the-agent-chooses-how-to-do-the-work)
go first. Explicit requests for a checklist, form or artifact are separate
follow-up cases. Manual controls and synthetic UI fixtures do not change any
tool's execution status. The original billing-runtime refusal was repaired. Designer inference and setup
tools now run. After deployed `03b4f698d`, actual DeepSeek main calls and form
creation pass admission. A masked secret card also persisted a synthetic key without its value entering chat. A supplied-data sheet was created, read back, exported and reopened in native Excel with correct formulas/totals; its default columns clip some headings. Export was a manual UI action, not a `sheet_export` tool receipt. An explicit Goal was admitted with protected original bytes and five required criteria. Three spontaneous parallel helpers failed in root
execution accounting, and subsequent turns fail DeepSeek history replay.
These are separately recorded defects, not blanket failures of every feature.
The user later reopened one bounded DeepWater job; its manual setup and paid
research are tracked separately from these agent-tool receipts.

## Scenario groups and acceptance

| Group | Ordinary business need | Evidence that closes the case |
| --- | --- | --- |
| Research | Compare suppliers, regulations, competitors or market opportunities for fictional firms in several industries | Actual search/fetch/research calls, dated primary sources, usable findings with links, limits labelled |
| Documents | Save a sourced brief in Documents and update an existing brief | Page id, saved version/content, reachable document and reload |
| Spreadsheets | Put researched figures in an Excel spreadsheet in Documents | Persisted sheet id/range, formulas/format where requested, exported XLSX reopened with the expected cells |
| Data display | Show a comparison, chart, dashboard or results in the conversation | Rendered data/card/widget and its readable source; correct values after reload |
| Forms and secrets | Ask the employee for missing inputs or securely connect a service | Persistent form card, validation, submitted response, frozen state after reload; secret metadata only, no secret in chat/tool receipts |
| Apps | Put findings into Linear or another named app the employee has not connected | Store lookup, matching app, reachable setup dialogue, accurate capabilities, actual connection state; authentic login remains a separately recorded prerequisite |
| To-dos | Track research work and show what is done, pending or blocked | Persisted to-do and ordered steps, chat card and owning surface, status after reload, reusable template when requested |
| Agent setup and teamwork | Hire different researchers through chat, delegate work and inspect results | Saved agents, model selections, role/access, doorway to each conversation, delegated result and usage |
| Work systems | Use projects, boards, tickets, clients, communications and knowledge the employee can reach | Entitled records read; test-created writes independently read back; no silent session-project narrowing |
| Scheduled work | Remind or repeat a test task and show/cancel it | Persisted schedule/trigger, correct destination and authorizer, visible control; avoid unintended real external sends |
| Private accounts | Read mail/calendar/browser and draft a reply | Named account, verified private scope, returned record/draft, review card; actual external send requires its own bounded case |
| Computers | Use an approved computer/program to read files or produce a result | Actual allowed machine/revision, command/session receipt, usable output, fences respected |
| Runtime internals | Goals, jobs, worker receipts and workflow steps | Appropriate role/runtime structural condition and durable records; an employee-facing prompt need not force internal plumbing |

Landing-page coverage derives from `web/src/home/teams-content.ts` (sales lead research/draft/approval/meeting; marketing posts/visuals/approval/schedule; support knowledge/order reply; finance overdue reminder; operations delay/board update; HR onboarding) and `web/src/home/content.ts` (scheduled messages, colleague replies, email drafts, agent handoffs, audit/cost, scoped access). A rendered marketing animation is an expectation, not execution proof. The user's requested forms, secret dialogue, to-dos, documents and Excel cases extend that matrix.

## Read-only production evidence routes

Use the existing authenticated Full Send session and selected-team boundary. These are reads, not instructions to mint or copy credentials.

| Evidence | Route and material fields |
| --- | --- |
| Messages and cards | `GET /api/threads/:threadId/messages`; message ids, agent authorship, card/artifact metadata and run association |
| Main run and progress | `GET /api/threads/:threadId/thinking` and `GET /api/threads/:threadId/runs/:runId/thinking`; progress is not saved-output proof |
| Conversation identity | `GET /api/threads/:threadId/conversation`, `GET /api/agents/:agentId/conversations` |
| Tool receipts | `GET /api/agents/:agentId/runs/:runId/tools`; names, success/error, timestamps and redacted summaries for entitled ordinary agents. Built-in operational reads are deliberately closed: one global agent spans multiple people's private DMs ([privacy rule](../standards/global-agents.md)). An empty built-in response is not evidence of no calls. Separately authorized, read-only production telemetry must be bounded to the exact test account and runs. |
| Agent and model catalog | `GET /api/agents?scope=all`, `GET /api/agents/models?agentId=:agentId`; persisted selection and live catalog model/provider ids |
| Personal model override | `GET /api/agents/:id/model-funding`; current subscription and grant version. This does not prove an actual inference route. |
| Agent operations | `GET /api/agents/:agentId/status`, `/availability`, `/activity`, `/run-failures`; built-in status/activity closure follows the same intentional privacy rule, and its page omits Activity. |
| Form/secret card | `GET /api/agent-cards/:cardId`; schema, status, response, respondent; secret presentation exposes provided status only |
| Secret storage | `GET /api/secrets`; reference/name/scope metadata only, never secret values |
| App request | `GET /api/agent-app-connection-requests/:id`; status, connection prerequisite, capabilities and redirect handling |
| App catalog | `GET /api/apps`, `GET /api/apps/:slug`, `GET /api/apps/categories` |
| To-do | `GET /api/agents/:agentId/todos`, `/todos/:todoId`, `/todo-items`, `/todo-templates`; or `GET /api/todos/:todoId` for card ownership |
| Document | `GET /api/knowledge-base/spaces/:spaceId/pages`, `GET /api/knowledge-base/pages/:pageId`, `/versions`, `/info`; saved content/version and accessible doorway |
| Spreadsheet | `GET /api/knowledge-base/pages/:pageId/spreadsheet`, `/spreadsheet/range`, `/spreadsheet/ops`, `/spreadsheet/export`; values, operations and generated export |
| Dashboard | `GET /api/dashboards/:id`, `GET /api/dashboard-widgets/:id/data` |
| Ticket | `GET /api/tasks/:taskId`, `/comments`, `/attachments`, `/checklist` |
| Approval | `GET /api/approvals/:approvalId`; pending/decided outcome and requested resource |
| Browser | `GET /api/threads/:threadId/agents/:agentId/browser/tabs`; authorized tab state, no copied cookies |
| Workflow | `GET /api/workflow-runs/:workflowRunId`; step outcomes and referenced saved results |

Do not treat configured model selection as actual main-model proof. Actual route needs a run's admitted model snapshot and main inference ledger invocation; utility/decision calls may use different models. The production debug trace or bounded read-only database inspection can supply that evidence if ordinary viewer routes omit it. `/api/ledger/usage` and token summary endpoints require platform super-admin and are not member evidence surfaces.

Built-in model selection is deliberately limited in `useAgentConfigForm.ts`: `modelOnly` shows personal subscription choices and the exact shared default. `model-funding` creates a per-person subscription grant; it cannot choose a different Ledger model. PA is one organisation-wide system-managed row, and the normal writer refuses edits. For isolated DeepSeek V4 Flash cases, use a private ordinary researcher/coordinator chosen from the live Ledger catalog, unless a supported scoped override is implemented. Never silently rewrite the shared PA model to satisfy this evaluation.

## Live operation receipts after billing-runtime repair

On deployed Nessie `262e21e87`, the unchanged Packaging, Hotel and Market
setup prompts produced 50 successful catalogue calls and one unsuccessful
catalogue group load. The oversized reference exhausted Packaging and Market
allowances, so catalogue discoverability remains partial. The Hotel proposal
used `agent_list` and `card_post`; accepting it led to `agent_create` in
continuation `81ad6205-0f99-4e59-9025-6c0335533348`. Its saved agent and own
chat were independently verified. See the [Hotel evidence](fullsend-live-hotel-2026-10-07.md)
and [Market evidence](fullsend-live-market-2026-10-07.md). These setup calls
used the Designer's shared OpenRouter route. The researcher's initial DeepSeek
call failed before tools. The later `03b4f698d` retest admitted actual DeepSeek
V4 Flash calls, selected three helpers spontaneously, and generated a form in
a separate fresh conversation. Helper completion and post-form continuation
still failed; no completed research result is claimed.

A later audit of fourteen exact test conversations also confirms two setup
receipts in Packaging run `a608dec1-5424-49e9-966e-b0f935dd9368`:
`agent_design_discover` returned the FullSend project, board and provider
capabilities (`8831fc68-4f98-4bce-970e-4b16e2975578`), and `message_history`
returned 23 messages with thread/reply links
(`de050389-afe9-4b5e-8676-085e18d241ea`). These establish discovery and retrieval,
not correct acceptance handling: the enclosing setup still created an agent
before acceptance and duplicated it afterward. They do not prove archived
context retrieval or continuity after compaction.

## Static built-ins

The `Trial boundary` column is an applicability decision, not an execution result.
`CATALOG` requires an admitted run; `TEAM_READ` requires a selected team and an entitled target;
`OWNED_WRITE` and `OWNED_REMOVE` require a disposable, test-owned target, with removal
only after its content and ownership are verified; `PRIVATE_READ` needs an actual
requester-bound account and an allowed private conversation; `AUTH_SETUP` needs
the existing scoped connection/review flow; `EXTERNAL_REVIEW` requires a
separate explicit external destination or send/delete review; `MACHINE_REVIEW`
requires a paired owner machine, active reviewed revision and exact operation
grant; `RUNTIME_ONLY` needs its workflow or Goal state and is not a free-standing
business prompt; `GRANT_ONLY` is not callable. A row can have a stricter
role/approval condition in its declaration; both must hold. Source fixtures do
not change a `NOT_RUN` production status. See the [8 October completion
ledger](fullsend-tools-completion-2026-10-08.md) for connected-app and live
prerequisites.

`executor_standing_policy_prepare` still has a legacy source definition and
direct handler fixture, but is deliberately absent from the registry and
dispatcher. [Current ticket work](../standards/ticket-work.md#upgrade-and-retained-records)
retires new standing policies and uses the agent's existing Computers access;
the old descriptor is not an omitted conversational tool.

`Default` means no special declaration in the definition, not unconditional runtime admission. `PA` names the assistant admission; a shipped specialist can also receive an exact id through its blueprint. `Identity specialist` means `identityDelegatedOnly`: the PA automatic arm is closed, and the specialist needs that exact blueprint identity tool id in its own human-requested home run. `Operator` is a separate explicit project grant on a live requester turn. All callable rows use the category's `tool_catalog` guide. `Workflow` is deterministic step dispatch. `Grant` is a non-callable permission.

| Tool | Discovery category | Declaration / role | Source | Status | Trial boundary |
| --- | --- | --- | --- | --- | --- |
| `tool_catalog` | Initial gateway | Exposed; list/open/load/release | `packages/runtime/src/tool-catalog.ts` | PARTIAL: list/open/load used; oversized-reference failure; release untested | CATALOG |
| `email_list` | agent-mailbox | Default | [builtin-email-tools.ts](../../packages/runtime/src/builtin-email-tools.ts#L66) | NOT_RUN | PRIVATE_READ |
| `email_read` | agent-mailbox | Default | [builtin-email-tools.ts](../../packages/runtime/src/builtin-email-tools.ts#L86) | NOT_RUN | PRIVATE_READ |
| `email_send` | agent-mailbox | Explicit grant, Approval | [builtin-email-tools.ts](../../packages/runtime/src/builtin-email-tools.ts#L23) | NOT_RUN | EXTERNAL_REVIEW |
| `agent_avatar_generate` | agents | Identity specialist | [builtin-agent-avatar-tools.ts](../../packages/runtime/src/builtin-agent-avatar-tools.ts#L12) | NOT_RUN | OWNED_WRITE |
| `agent_avatar_update` | agents | Identity specialist | [builtin-agent-avatar-tools.ts](../../packages/runtime/src/builtin-agent-avatar-tools.ts#L50) | NOT_RUN | OWNED_WRITE |
| `agent_bind_channel` | agents | PA | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L336) | NOT_RUN | OWNED_WRITE |
| `agent_conversation_start` | agents | Default | [builtin-conversation-tools.ts](../../packages/runtime/src/builtin-conversation-tools.ts#L8) | PARTIAL: run `58842aa7` created conversation `ee93e1e5`; its five-Flash-call run completed, but this was an unwanted duplicate workaround | OWNED_WRITE |
| `agent_conversations_list` | agents | Default | [builtin-conversation-tools.ts](../../packages/runtime/src/builtin-conversation-tools.ts#L56) | FAILED: run `58842aa7` listed two entitled private conversations, then its unknown title-author provenance aborted the next provider boundary | TEAM_READ |
| `agent_create` | agents | Identity specialist | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L76) | PASS_SETUP: Hotel Operations Scout saved with requested model | OWNED_WRITE |
| `agent_deepwater_access_set` | agents | Identity specialist | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L333) | NOT_RUN | OWNED_WRITE |
| `agent_delete` | agents | Identity specialist | [builtin-agent-lifecycle-tools.ts](../../packages/runtime/src/builtin-agent-lifecycle-tools.ts#L15) | NOT_RUN | OWNED_REMOVE |
| `agent_design_discover` | agents | Identity specialist, Live human | [builtin-agent-design-tools.ts](../../packages/runtime/src/builtin-agent-design-tools.ts#L4) | PASS_SETUP: Packaging run `a608dec1`, receipt `8831fc68`, scoped project, board and provider discovery; full acceptance flow remains partial | TEAM_READ |
| `agent_handoff` | agents | Default | [builtin-handoff-tools.ts](../../packages/runtime/src/builtin-handoff-tools.ts#L28) | NOT_RUN | OWNED_WRITE |
| `agent_list` | agents | PA | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L41) | PASS_SETUP: scoped setup lookup; populated-list coverage pending | TEAM_READ |
| `agent_peer_delegate` | agents | Shared, Explicit grant | [builtin-peer-delegation-tools.ts](../../packages/runtime/src/builtin-peer-delegation-tools.ts#L5) | NOT_RUN | OWNED_WRITE |
| `agent_read` | agents | Identity specialist | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L158) | NOT_RUN | TEAM_READ |
| `agent_specialist_delegate` | agents | Shared | [builtin-specialist-tools.ts](../../packages/runtime/src/builtin-specialist-tools.ts#L72) | NOT_RUN | OWNED_WRITE |
| `agent_specialist_status` | agents | Shared | [builtin-specialist-tools.ts](../../packages/runtime/src/builtin-specialist-tools.ts#L95) | NOT_RUN | TEAM_READ |
| `agent_specialists_present` | agents | Identity specialist | [builtin-specialist-tools.ts](../../packages/runtime/src/builtin-specialist-tools.ts#L58) | NOT_RUN | TEAM_READ |
| `agent_specialists_read` | agents | Identity specialist | [builtin-specialist-tools.ts](../../packages/runtime/src/builtin-specialist-tools.ts#L7) | NOT_RUN | TEAM_READ |
| `agent_specialists_remove` | agents | Identity specialist | [builtin-specialist-tools.ts](../../packages/runtime/src/builtin-specialist-tools.ts#L43) | NOT_RUN | OWNED_REMOVE |
| `agent_specialists_set` | agents | Identity specialist | [builtin-specialist-tools.ts](../../packages/runtime/src/builtin-specialist-tools.ts#L20) | NOT_RUN | OWNED_WRITE |
| `agent_tool_access_inspect` | agents | Identity specialist | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L332) | NOT_RUN | TEAM_READ |
| `agent_tool_access_set` | agents | Identity specialist | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L302) | NOT_RUN | OWNED_WRITE |
| `agent_tool_catalog` | agents | Identity specialist | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L275) | PASS_SETUP: full and web/mail-filtered reads in run 92e4d1ee; setup later timed out | TEAM_READ |
| `agent_trigger_delete` | agents | Identity specialist | [builtin-agent-lifecycle-tools.ts](../../packages/runtime/src/builtin-agent-lifecycle-tools.ts#L15) | NOT_RUN | OWNED_REMOVE |
| `agent_trigger_list` | agents | Identity specialist | [builtin-agent-lifecycle-tools.ts](../../packages/runtime/src/builtin-agent-lifecycle-tools.ts#L15) | NOT_RUN | TEAM_READ |
| `agent_trigger_update` | agents | Identity specialist, Operator | [builtin-agent-lifecycle-tools.ts](../../packages/runtime/src/builtin-agent-lifecycle-tools.ts#L15) | NOT_RUN | OWNED_WRITE |
| `agent_unbind_channel` | agents | Identity specialist | [builtin-agent-lifecycle-tools.ts](../../packages/runtime/src/builtin-agent-lifecycle-tools.ts#L15) | NOT_RUN | OWNED_WRITE |
| `agent_update` | agents | Identity specialist | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L182) | NOT_RUN | OWNED_WRITE |
| `create_goal` | agents | Default | [builtin-goal-tools.ts](../../packages/runtime/src/builtin-goal-tools.ts#L11) | PASS_SETUP: run 026f80b7 admitted owner 34bad232, five required criteria and verified original-byte hash; completion/compaction remain open | OWNED_WRITE |
| `delegate` | agents | Default | [builtin-worker-tools.ts](../../packages/runtime/src/builtin-worker-tools.ts#L81) | FAILED: spontaneously chosen three times in ae9c6be5; held-capacity and unknown-usage failures | OWNED_WRITE |
| `get_goal` | agents | Default | [builtin-goal-tools.ts](../../packages/runtime/src/builtin-goal-tools.ts#L18) | NOT_RUN | TEAM_READ |
| `outcome_job_access_block` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L132) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_approve` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L109) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_artifact` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L119) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_design` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L43) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_discover` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L33) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_finish` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L174) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_open` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L7) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_present` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L99) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_propose` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L55) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_save_team` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L154) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_start` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L19) | NOT_RUN | RUNTIME_ONLY |
| `outcome_job_stop` | agents | Default | [builtin-outcome-job-tools.ts](../../packages/runtime/src/builtin-outcome-job-tools.ts#L165) | NOT_RUN | RUNTIME_ONLY |
| `spawn_subtask` | agents | Default | [builtin-worker-tools.ts](../../packages/runtime/src/builtin-worker-tools.ts#L26) | NOT_RUN | OWNED_WRITE |
| `update_goal` | agents | Default | [builtin-goal-tools.ts](../../packages/runtime/src/builtin-goal-tools.ts#L23) | NOT_RUN | OWNED_WRITE |
| `worker_report` | agents | Default | [builtin-worker-tools.ts](../../packages/runtime/src/builtin-worker-tools.ts#L6) | NOT_RUN | RUNTIME_ONLY |
| `account_connections_list` | apps | PA, Live human | [builtin-account-tools.ts](../../packages/runtime/src/builtin-account-tools.ts#L5) | NOT_RUN | PRIVATE_READ |
| `app_connect_request` | apps | Live human | [builtin-app-setup-tools.ts](../../packages/runtime/src/builtin-app-setup-tools.ts#L49) | PARTIAL — Jira offer card in thread `84db714d-7e8c-4375-9f88-e6d9c9576fc1`; no connection completed. Card says no sign-in while the final answer predicts sign-in. Jira deferred by user. | AUTH_SETUP |
| `app_search` | apps | Default | [builtin-app-setup-tools.ts](../../packages/runtime/src/builtin-app-setup-tools.ts#L14) | PARTIAL — Asana exact lookup returns no app; Jira exact lookup recovers after broad-query misses. Search receipt `ed1d864f-3160-43e9-bbeb-4aa77b29e796` and Jira run `3f05ec56-ec99-415c-a245-122522e0b337`. | PRIVATE_READ |
| `connector_authorize` | apps | PA | [builtin-connector-tools.ts](../../packages/runtime/src/builtin-connector-tools.ts#L138) | NOT_RUN | AUTH_SETUP |
| `connector_discover` | apps | PA | [builtin-connector-tools.ts](../../packages/runtime/src/builtin-connector-tools.ts#L61) | NOT_RUN | PRIVATE_READ |
| `connector_install` | apps | PA | [builtin-connector-tools.ts](../../packages/runtime/src/builtin-connector-tools.ts#L82) | NOT_RUN | AUTH_SETUP |
| `connector_library_search` | apps | PA | [builtin-connector-tools.ts](../../packages/runtime/src/builtin-connector-tools.ts#L40) | NOT_RUN | PRIVATE_READ |
| `connector_list` | apps | PA | [builtin-connector-tools.ts](../../packages/runtime/src/builtin-connector-tools.ts#L23) | NOT_RUN | PRIVATE_READ |
| `connector_test` | apps | PA | [builtin-connector-tools.ts](../../packages/runtime/src/builtin-connector-tools.ts#L159) | NOT_RUN | PRIVATE_READ |
| `connector_uninstall` | apps | PA | [builtin-connector-tools.ts](../../packages/runtime/src/builtin-connector-tools.ts#L178) | NOT_RUN | AUTH_SETUP |
| `browser_act` | browser | Explicit grant, Approval | [builtin-browser-tools.ts](../../packages/runtime/src/builtin-browser-tools.ts#L123) | NOT_RUN | EXTERNAL_REVIEW |
| `browser_close` | browser | Explicit grant | [builtin-browser-tools.ts](../../packages/runtime/src/builtin-browser-tools.ts#L200) | NOT_RUN | EXTERNAL_REVIEW |
| `browser_download` | browser | Explicit grant | [builtin-browser-tools.ts](../../packages/runtime/src/builtin-browser-tools.ts#L347) | NOT_RUN | PRIVATE_READ |
| `browser_login_request` | browser | Explicit grant | [builtin-browser-tools.ts](../../packages/runtime/src/builtin-browser-tools.ts#L213) | NOT_RUN | AUTH_SETUP |
| `browser_observe` | browser | Explicit grant | [builtin-browser-tools.ts](../../packages/runtime/src/builtin-browser-tools.ts#L97) | NOT_RUN | PRIVATE_READ |
| `browser_open` | browser | Explicit grant | [builtin-browser-tools.ts](../../packages/runtime/src/builtin-browser-tools.ts#L59) | NOT_RUN | EXTERNAL_REVIEW |
| `browser_secret_fill` | browser | Explicit grant | [builtin-browser-tools.ts](../../packages/runtime/src/builtin-browser-tools.ts#L314) | NOT_RUN | EXTERNAL_REVIEW |
| `browser_secret_request` | browser | Explicit grant | [builtin-browser-tools.ts](../../packages/runtime/src/builtin-browser-tools.ts#L277) | NOT_RUN | AUTH_SETUP |
| `browser_tabs` | browser | Explicit grant | [builtin-browser-tools.ts](../../packages/runtime/src/builtin-browser-tools.ts#L173) | NOT_RUN | PRIVATE_READ |
| `call_start` | calls | PA | [builtin-comms-tools.ts](../../packages/runtime/src/builtin-comms-tools.ts#L76) | NOT_RUN | EXTERNAL_REVIEW |
| `meeting_link_create` | calls | PA | [builtin-comms-tools.ts](../../packages/runtime/src/builtin-comms-tools.ts#L47) | NOT_RUN | EXTERNAL_REVIEW |
| `channel_archive` | channels | PA | [builtin-channel-tools.ts](../../packages/runtime/src/builtin-channel-tools.ts#L101) | NOT_RUN | OWNED_REMOVE |
| `channel_create` | channels | PA, Operator | [builtin-channel-tools.ts](../../packages/runtime/src/builtin-channel-tools.ts#L148) | NOT_RUN | OWNED_WRITE |
| `channel_find` | channels | Default | [builtin-channel-tools.ts](../../packages/runtime/src/builtin-channel-tools.ts#L12) | NOT_RUN | TEAM_READ |
| `channel_join` | channels | PA | [builtin-channel-tools.ts](../../packages/runtime/src/builtin-channel-tools.ts#L127) | NOT_RUN | OWNED_WRITE |
| `channel_list` | channels | Default | [builtin-channel-tools.ts](../../packages/runtime/src/builtin-channel-tools.ts#L38) | NOT_RUN | TEAM_READ |
| `channel_update` | channels | PA | [builtin-channel-tools.ts](../../packages/runtime/src/builtin-channel-tools.ts#L63) | NOT_RUN | OWNED_WRITE |
| `pa_join_channel` | channels | PA | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L358) | NOT_RUN | OWNED_WRITE |
| `clients_handover` | clients | Shared | [builtin-clients-tools.ts](../../packages/runtime/src/builtin-clients-tools.ts#L108) | NOT_RUN | OWNED_WRITE |
| `clients_list` | clients | Shared | [builtin-clients-tools.ts](../../packages/runtime/src/builtin-clients-tools.ts#L38) | NOT_RUN | TEAM_READ |
| `clients_read` | clients | Shared | [builtin-clients-tools.ts](../../packages/runtime/src/builtin-clients-tools.ts#L63) | NOT_RUN | TEAM_READ |
| `clients_reply` | clients | Shared, Approval | [builtin-clients-tools.ts](../../packages/runtime/src/builtin-clients-tools.ts#L85) | NOT_RUN | EXTERNAL_REVIEW |
| `agent_communication_read` | conversation | Default | [builtin-conversation-tools.ts](../../packages/runtime/src/builtin-conversation-tools.ts#L124) | NOT_RUN | TEAM_READ |
| `agent_communications_list` | conversation | Default | [builtin-conversation-tools.ts](../../packages/runtime/src/builtin-conversation-tools.ts#L105) | NOT_RUN | TEAM_READ |
| `agent_conversation_send` | conversation | Default | [builtin-conversation-tools.ts](../../packages/runtime/src/builtin-conversation-tools.ts#L81) | NOT_RUN | EXTERNAL_REVIEW |
| `authored_message_search` | conversation | PA | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L122) | NOT_RUN | TEAM_READ |
| `card_post` | conversation | Default | [builtin-card-tools.ts](../../packages/runtime/src/builtin-card-tools.ts#L18) | PARTIAL: form 1fb8a4de and masked synthetic-secret card 4e82235f persisted answers after reload; continuation failed; proposal 58cbf084 did not prevent premature and duplicate creation | OWNED_WRITE |
| `conversation_reference` | conversation | Default | [builtin-navigation-tools.ts](../../packages/runtime/src/builtin-navigation-tools.ts#L19) | NOT_RUN | TEAM_READ |
| `event_result_submit` | conversation | Default | [builtin-internal-event-tools.ts](../../packages/runtime/src/builtin-internal-event-tools.ts#L16) | NOT_RUN | RUNTIME_ONLY |
| `history_lookup` | conversation | Default | [builtin-history-tools.ts](../../packages/runtime/src/builtin-history-tools.ts#L66) | NOT_RUN | TEAM_READ |
| `message_delete` | conversation | Default | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L376) | NOT_RUN | OWNED_REMOVE |
| `message_edit` | conversation | Default | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L320) | NOT_RUN | OWNED_WRITE |
| `message_history` | conversation | Default | [builtin-history-tools.ts](../../packages/runtime/src/builtin-history-tools.ts#L18) | PARTIAL: Packaging run `a608dec1`, receipt `de050389`, 23 messages and canonical reply links returned; prior acceptance still mishandled, no compaction or archive retrieval proof | TEAM_READ |
| `message_search` | conversation | Default | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L288) | NOT_RUN | TEAM_READ |
| `message_send` | conversation | Workflow only | [workflow-tools.ts](../../packages/runtime/src/workflow-tools.ts#L59) | NOT_RUN | RUNTIME_ONLY |
| `nessie_link` | conversation | Default | [builtin-navigation-tools.ts](../../packages/runtime/src/builtin-navigation-tools.ts#L52) | NOT_RUN | TEAM_READ |
| `react` | conversation | Default | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L344) | NOT_RUN | OWNED_WRITE |
| `send_message` | conversation | Explicit grant | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L169) | NOT_RUN | EXTERNAL_REVIEW |
| `dashboard_create` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L72) | NOT_RUN | OWNED_WRITE |
| `dashboard_delta_apply` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L23) | NOT_RUN | OWNED_WRITE |
| `dashboard_list` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L49) | NOT_RUN | TEAM_READ |
| `dashboard_present` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L403) | NOT_RUN | OWNED_WRITE |
| `dashboard_presentation_update` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L362) | NOT_RUN | OWNED_WRITE |
| `dashboard_read` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L384) | NOT_RUN | TEAM_READ |
| `dashboard_source_create` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L156) | NOT_RUN | OWNED_WRITE |
| `dashboard_source_import` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L218) | NOT_RUN | OWNED_WRITE |
| `dashboard_source_list` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L99) | NOT_RUN | TEAM_READ |
| `dashboard_source_probe` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L113) | NOT_RUN | TEAM_READ |
| `dashboard_source_set_credential` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L189) | NOT_RUN | AUTH_SETUP |
| `dashboard_ticket_data` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L36) | NOT_RUN | TEAM_READ |
| `dashboard_widget_add` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L257) | NOT_RUN | OWNED_WRITE |
| `dashboard_widget_move` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L317) | NOT_RUN | OWNED_WRITE |
| `dashboard_widget_post` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L435) | NOT_RUN | OWNED_WRITE |
| `dashboard_widget_remove` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L345) | NOT_RUN | OWNED_REMOVE |
| `dashboard_widget_update` | dashboards | Default | [builtin-dashboard-tools.ts](../../packages/runtime/src/builtin-dashboard-tools.ts#L296) | NOT_RUN | OWNED_WRITE |
| `calendar_event_cancel` | email-calendar | Explicit grant, Approval | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L293) | NOT_RUN | EXTERNAL_REVIEW |
| `calendar_event_create` | email-calendar | Explicit grant, Approval | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L235) | NOT_RUN | EXTERNAL_REVIEW |
| `calendar_event_respond` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L313) | NOT_RUN | EXTERNAL_REVIEW |
| `calendar_event_update` | email-calendar | Explicit grant, Approval | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L267) | NOT_RUN | EXTERNAL_REVIEW |
| `calendar_events_list` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L194) | NOT_RUN | PRIVATE_READ |
| `calendar_freebusy` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L214) | NOT_RUN | PRIVATE_READ |
| `calendar_list` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L184) | NOT_RUN | PRIVATE_READ |
| `comms_connect_card` | email-calendar | PA | [builtin-comms-tools.ts](../../packages/runtime/src/builtin-comms-tools.ts#L15) | NOT_RUN | AUTH_SETUP |
| `contacts_search` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L421) | NOT_RUN | PRIVATE_READ |
| `email_account_agent_access` | email-calendar | PA | [builtin-email-account-tools.ts](../../packages/runtime/src/builtin-email-account-tools.ts#L161) | NOT_RUN | AUTH_SETUP |
| `email_account_check` | email-calendar | PA | [builtin-email-account-tools.ts](../../packages/runtime/src/builtin-email-account-tools.ts#L124) | NOT_RUN | PRIVATE_READ |
| `email_account_connect` | email-calendar | PA | [builtin-email-account-tools.ts](../../packages/runtime/src/builtin-email-account-tools.ts#L100) | NOT_RUN | AUTH_SETUP |
| `email_account_disconnect` | email-calendar | PA, Approval | [builtin-email-account-tools.ts](../../packages/runtime/src/builtin-email-account-tools.ts#L142) | NOT_RUN | AUTH_SETUP |
| `email_account_list` | email-calendar | PA | [builtin-email-account-tools.ts](../../packages/runtime/src/builtin-email-account-tools.ts#L86) | NOT_RUN | PRIVATE_READ |
| `gmail_attachment_read` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L375) | NOT_RUN | PRIVATE_READ |
| `gmail_attachment_save` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L397) | NOT_RUN | OWNED_WRITE |
| `gmail_draft_create` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L105) | NOT_RUN | EXTERNAL_REVIEW |
| `gmail_draft_send` | email-calendar | Explicit grant, Approval | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L162) | NOT_RUN | EXTERNAL_REVIEW |
| `gmail_draft_update` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L138) | NOT_RUN | EXTERNAL_REVIEW |
| `gmail_labels_list` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L338) | NOT_RUN | PRIVATE_READ |
| `gmail_message_read` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L89) | NOT_RUN | PRIVATE_READ |
| `gmail_organise` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L350) | NOT_RUN | EXTERNAL_REVIEW |
| `gmail_search` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L45) | NOT_RUN | PRIVATE_READ |
| `gmail_thread_read` | email-calendar | Explicit grant | [builtin-google-tools.ts](../../packages/runtime/src/builtin-google-tools.ts#L71) | NOT_RUN | PRIVATE_READ |
| `mail_present` | email-calendar | Explicit grant | [builtin-mail-presentation-tools.ts](../../packages/runtime/src/builtin-mail-presentation-tools.ts#L16) | NOT_RUN | OWNED_WRITE |
| `mailbox_compose` | email-calendar | Explicit grant | [builtin-mailbox-tools.ts](../../packages/runtime/src/builtin-mailbox-tools.ts#L33) | NOT_RUN | EXTERNAL_REVIEW |
| `mailbox_read` | email-calendar | Explicit grant | [builtin-mailbox-tools.ts](../../packages/runtime/src/builtin-mailbox-tools.ts#L93) | NOT_RUN | PRIVATE_READ |
| `mailbox_search` | email-calendar | Explicit grant | [builtin-mailbox-tools.ts](../../packages/runtime/src/builtin-mailbox-tools.ts#L61) | NOT_RUN | PRIVATE_READ |
| `mailbox_send` | email-calendar | Explicit grant, Approval | [builtin-mailbox-tools.ts](../../packages/runtime/src/builtin-mailbox-tools.ts#L114) | NOT_RUN | EXTERNAL_REVIEW |
| `executor_agent_access_prepare` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L118) | NOT_RUN | MACHINE_REVIEW |
| `executor_agent_grant_prepare` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L144) | NOT_RUN | MACHINE_REVIEW |
| `executor_descriptor_review_prepare` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L96) | NOT_RUN | MACHINE_REVIEW |
| `executor_drain` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L54) | NOT_RUN | MACHINE_REVIEW |
| `executor_inspect` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L25) | NOT_RUN | MACHINE_REVIEW |
| `executor_list` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L12) | NOT_RUN | MACHINE_REVIEW |
| `executor_pair` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L42) | NOT_RUN | MACHINE_REVIEW |
| `executor_pause` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L54) | NOT_RUN | MACHINE_REVIEW |
| `executor_private_assignment_prepare` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L169) | NOT_RUN | MACHINE_REVIEW |
| `executor_revoke` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L54) | NOT_RUN | MACHINE_REVIEW |
| `executor_workspace_promotion_prepare` | executors | PA | [builtin-executor-tools.ts](../../packages/runtime/src/builtin-executor-tools.ts#L193) | NOT_RUN | MACHINE_REVIEW |
| `attachment_list` | files | Default | [builtin-attachment-tools.ts](../../packages/runtime/src/builtin-attachment-tools.ts#L30) | PARTIAL: receipt `07cf3774` in run `ba63292d` found printer XLSX `9a34a111` (8,153 bytes); enclosing unintended follow-up failed; download not verified | TEAM_READ |
| `attachment_read` | files | Default | [builtin-attachment-tools.ts](../../packages/runtime/src/builtin-attachment-tools.ts#L49) | NOT_RUN | TEAM_READ |
| `attachment_upload` | files | Default | [builtin-attachment-tools.ts](../../packages/runtime/src/builtin-attachment-tools.ts#L4) | NOT_RUN | OWNED_WRITE |
| `file_glob` | files | Default | [builtin-tools-sandboxed.ts](../../packages/runtime/src/builtin-tools-sandboxed.ts#L184) | NOT_RUN | TEAM_READ |
| `file_read` | files | Default | [builtin-tools-sandboxed.ts](../../packages/runtime/src/builtin-tools-sandboxed.ts#L124) | NOT_RUN | TEAM_READ |
| `file_write` | files | Default | [builtin-tools-sandboxed.ts](../../packages/runtime/src/builtin-tools-sandboxed.ts#L150) | NOT_RUN | OWNED_WRITE |
| `document_read` | knowledge | Default | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L258) | NOT_RUN | TEAM_READ |
| `kb_comment_add` | knowledge | Default | [builtin-kb-comment-tools.ts](../../packages/runtime/src/builtin-kb-comment-tools.ts#L31) | NOT_RUN | OWNED_WRITE |
| `kb_comment_reply` | knowledge | Default | [builtin-kb-comment-tools.ts](../../packages/runtime/src/builtin-kb-comment-tools.ts#L50) | NOT_RUN | OWNED_WRITE |
| `kb_comment_resolve` | knowledge | Default | [builtin-kb-comment-tools.ts](../../packages/runtime/src/builtin-kb-comment-tools.ts#L69) | NOT_RUN | OWNED_WRITE |
| `kb_comments_list` | knowledge | Default | [builtin-kb-comment-tools.ts](../../packages/runtime/src/builtin-kb-comment-tools.ts#L7) | NOT_RUN | TEAM_READ |
| `kb_document_compose` | knowledge | Default | [builtin-kb-tools.ts](../../packages/runtime/src/builtin-kb-tools.ts#L191) | PARTIAL — Willow run `6c7ddb89`, receipt `c7806f2c`, published page/version persisted; direct link 404, Documents preview unavailable | OWNED_WRITE |
| `kb_document_edit` | knowledge | Default | [builtin-kb-tools.ts](../../packages/runtime/src/builtin-kb-tools.ts#L239) | PASS: receipt `b94608d8` in run `3a4888a4` edited the same handover page to published version 2; native reopen verified all three corrections | OWNED_WRITE |
| `kb_draft_write` | knowledge | Default | [builtin-kb-tools.ts](../../packages/runtime/src/builtin-kb-tools.ts#L130) | NOT_RUN | OWNED_WRITE |
| `kb_file` | knowledge | Default | [builtin-kb-tools.ts](../../packages/runtime/src/builtin-kb-tools.ts#L284) | NOT_RUN | TEAM_READ |
| `kb_list` | knowledge | Default | [builtin-kb-tools.ts](../../packages/runtime/src/builtin-kb-tools.ts#L99) | PASS — Willow run `6c7ddb89`, receipt `9f27b41e`, reachable private agent Documents space | TEAM_READ |
| `kb_note_add` | knowledge | Default | [builtin-kb-comment-tools.ts](../../packages/runtime/src/builtin-kb-comment-tools.ts#L92) | NOT_RUN | OWNED_WRITE |
| `kb_page_diff` | knowledge | Default | [builtin-kb-tools.ts](../../packages/runtime/src/builtin-kb-tools.ts#L78) | NOT_RUN | TEAM_READ |
| `kb_page_read` | knowledge | Default | [builtin-kb-tools.ts](../../packages/runtime/src/builtin-kb-tools.ts#L45) | PARTIAL — correction run `00a9ab80`, receipt `3807a1b0` returned saved Markdown, then source-hash revalidation falsely refused it; source repair awaits live retest | TEAM_READ |
| `kb_publish_request` | knowledge | Default | [builtin-kb-tools.ts](../../packages/runtime/src/builtin-kb-tools.ts#L312) | NOT_RUN | OWNED_WRITE |
| `kb_search` | knowledge | Default | [builtin-kb-tools.ts](../../packages/runtime/src/builtin-kb-tools.ts#L9) | PASS — correction run `00a9ab80`, receipt `0936018c`, found the saved Willow report subsequently read by exact page id | TEAM_READ |
| `kb_space_create` | knowledge | PA, Operator, Live human | [builtin-project-operator-tools.ts](../../packages/runtime/src/builtin-project-operator-tools.ts#L117) | NOT_RUN | OWNED_WRITE |
| `memory_save` | knowledge | Default | [builtin-memory-tools.ts](../../packages/runtime/src/builtin-memory-tools.ts#L47) | PASS — run `fc139748`, receipt `af0af5fb`, exact user-owned Thought `b628baa9` persisted; review UI remains separate | OWNED_WRITE |
| `memory_search` | knowledge | Default | [builtin-memory-tools.ts](../../packages/runtime/src/builtin-memory-tools.ts#L20) | PASS — run `3f2451df`, receipts `99b25708` and `7a2e9dd3`, exact saved preference recalled; spontaneous recall failed separately | TEAM_READ |
| `project_create` | projects | PA, Operator | [builtin-team-structure-tools.ts](../../packages/runtime/src/builtin-team-structure-tools.ts#L88) | NOT_RUN | OWNED_WRITE |
| `project_list` | projects | PA, Operator | [builtin-team-structure-tools.ts](../../packages/runtime/src/builtin-team-structure-tools.ts#L27) | NOT_RUN | TEAM_READ |
| `project_operator` | projects | Grant; non-callable | [builtin-project-operator-tools.ts](../../packages/runtime/src/builtin-project-operator-tools.ts#L24) | NOT_RUN | GRANT_ONLY |
| `project_structure_read` | projects | Identity specialist, Operator | [builtin-team-structure-tools.ts](../../packages/runtime/src/builtin-team-structure-tools.ts#L58) | NOT_RUN | TEAM_READ |
| `team_create` | projects | PA, Operator | [builtin-team-structure-tools.ts](../../packages/runtime/src/builtin-team-structure-tools.ts#L125) | NOT_RUN | OWNED_WRITE |
| `ticket_archive_done` | projects | PA | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L189) | NOT_RUN | OWNED_REMOVE |
| `ticket_assign` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L165) | NOT_RUN | OWNED_WRITE |
| `ticket_attachment_add` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L147) | NOT_RUN | OWNED_WRITE |
| `ticket_attachment_list` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L141) | NOT_RUN | TEAM_READ |
| `ticket_attachment_remove` | projects | PA | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L153) | NOT_RUN | OWNED_REMOVE |
| `ticket_board_column_create` | projects | PA, Operator, Live human | [builtin-project-operator-tools.ts](../../packages/runtime/src/builtin-project-operator-tools.ts#L67) | NOT_RUN | OWNED_WRITE |
| `ticket_board_column_update` | projects | PA, Operator, Live human | [builtin-project-operator-tools.ts](../../packages/runtime/src/builtin-project-operator-tools.ts#L92) | NOT_RUN | OWNED_WRITE |
| `ticket_board_create` | projects | PA, Project delegation, Operator, Explicit grant | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L197) | NOT_RUN | OWNED_WRITE |
| `ticket_board_read` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L76) | NOT_RUN | TEAM_READ |
| `ticket_checklist_apply` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L64) | NOT_RUN | OWNED_WRITE |
| `ticket_checklist_read` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L58) | NOT_RUN | TEAM_READ |
| `ticket_checklist_step_update` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L70) | NOT_RUN | OWNED_WRITE |
| `ticket_comment_add` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L112) | NOT_RUN | OWNED_WRITE |
| `ticket_comment_delete` | projects | PA | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L135) | NOT_RUN | OWNED_REMOVE |
| `ticket_comment_list` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L106) | NOT_RUN | TEAM_READ |
| `ticket_comment_update` | projects | PA | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L129) | NOT_RUN | OWNED_WRITE |
| `ticket_create` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L82) | NOT_RUN | OWNED_WRITE |
| `ticket_fields_read` | projects | PA | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L159) | NOT_RUN | TEAM_READ |
| `ticket_iteration_set` | projects | PA | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L183) | NOT_RUN | OWNED_WRITE |
| `ticket_label_create` | projects | PA, Project delegation, Operator | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L100) | NOT_RUN | OWNED_WRITE |
| `ticket_labels_read` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L94) | NOT_RUN | TEAM_READ |
| `ticket_list` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L28) | NOT_RUN | TEAM_READ |
| `ticket_move` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L171) | NOT_RUN | OWNED_WRITE |
| `ticket_people_read` | projects | PA | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L46) | NOT_RUN | TEAM_READ |
| `ticket_read` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L52) | NOT_RUN | TEAM_READ |
| `ticket_search` | projects | PA | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L34) | NOT_RUN | TEAM_READ |
| `ticket_search_remote` | projects | PA | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L40) | NOT_RUN | TEAM_READ |
| `ticket_transition` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L177) | NOT_RUN | OWNED_WRITE |
| `ticket_update` | projects | PA, Project delegation | [builtin-ticket-tools.ts](../../packages/runtime/src/builtin-ticket-tools.ts#L88) | NOT_RUN | OWNED_WRITE |
| `agent_trigger_create` | scheduling | PA, Operator | [builtin-agent-tools.ts](../../packages/runtime/src/builtin-agent-tools.ts#L377) | NOT_RUN | OWNED_WRITE |
| `cancel_scheduled_task` | scheduling | Default | [builtin-schedule-tools.ts](../../packages/runtime/src/builtin-schedule-tools.ts#L101) | NOT_RUN | OWNED_REMOVE |
| `check_back_in` | scheduling | Default | [builtin-schedule-tools.ts](../../packages/runtime/src/builtin-schedule-tools.ts#L131) | PASS_SETUP: live run `cfb7fcb8` created `639cdb81`, due 599.989 seconds after creation, exact same thread; delivery intentionally untested because the person cancelled it | OWNED_WRITE |
| `list_check_back_ins` | scheduling | Default | [builtin-schedule-tools.ts](../../packages/runtime/src/builtin-schedule-tools.ts#L164) | PASS: live `cfb7fcb8` returned no pending reminder before creation; `0e00a5a1` retrieved the exact newly created pending reminder | TEAM_READ |
| `cancel_check_back_in` | scheduling | Default | [builtin-schedule-tools.ts](../../packages/runtime/src/builtin-schedule-tools.ts#L180) | PASS: ordinary cancellation in `0e00a5a1` cancelled `639cdb81`; independent database read confirmed cancelled/person before due time; Details route remains a separate UI failure | OWNED_REMOVE |
| `list_scheduled_tasks` | scheduling | Default | [builtin-schedule-tools.ts](../../packages/runtime/src/builtin-schedule-tools.ts#L86) | PARTIAL: run `3c5a2496`, receipt `35e46d85`, empty list returned; populated list remains untested | TEAM_READ |
| `schedule_task` | scheduling | Default | [builtin-schedule-tools.ts](../../packages/runtime/src/builtin-schedule-tools.ts#L6) | FAILED: run `3c5a2496`, receipt `cd830ce9`, past-time refusal; source clock rounded down to the hour, repair pending live retest | OWNED_WRITE |
| `workflow_trigger_create` | scheduling | PA, Operator, Live human | [builtin-workflow-authoring-tools.ts](../../packages/runtime/src/builtin-workflow-authoring-tools.ts#L160) | NOT_RUN | OWNED_WRITE |
| `social_comment_hide` | social | Shared, Approval | [builtin-social-tools.ts](../../packages/runtime/src/builtin-social-tools.ts#L83) | NOT_RUN | EXTERNAL_REVIEW |
| `social_comment_reply` | social | Shared, Approval | [builtin-social-tools.ts](../../packages/runtime/src/builtin-social-tools.ts#L60) | NOT_RUN | EXTERNAL_REVIEW |
| `social_comments_list` | social | Shared | [builtin-social-tools.ts](../../packages/runtime/src/builtin-social-tools.ts#L38) | NOT_RUN | PRIVATE_READ |
| `sheet_create` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L345) | PASS_SETUP: receipt a6561f7c in run 6f3ed664 created page 57628822 after one missing-space refusal; formulas/fictional data verified in UI and exported XLSX | OWNED_WRITE |
| `sheet_describe` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L40) | PARTIAL: receipt `bf05ba92` read printer workbook head 22 and both tabs; native tabs independently reopened; indexing/export remain partial | TEAM_READ |
| `sheet_export` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L384) | PARTIAL — run `9439dc66`, XLSX stored (9563 bytes), post failed ownership check; final download link malformed; reopen pending | TEAM_READ |
| `sheet_filter` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L279) | NOT_RUN | OWNED_WRITE |
| `sheet_find` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L91) | PARTIAL: receipt `f046a3bf` in run `6aee419a` returned zero #VALUE! matches across 221 scanned cells; no independent exhaustive search comparison | TEAM_READ |
| `sheet_format_range` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L195) | PARTIAL — run `9439dc66`, 12 persisted formatting-operation receipts; rendered workbook/readability not yet verified | OWNED_WRITE |
| `sheet_read_range` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L53) | PASS_SETUP: receipt acea905c in run 6f3ed664 read Quotes A1:D9; values/formulas independently reconciled | TEAM_READ |
| `sheet_replace` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L124) | NOT_RUN | OWNED_WRITE |
| `sheet_structure` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L233) | PARTIAL — run `9439dc66`, resize/freeze operation receipts; rendered workbook not yet verified | OWNED_WRITE |
| `sheet_tabs` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L320) | NOT_RUN | TEAM_READ |
| `sheet_versions` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L413) | NOT_RUN | TEAM_READ |
| `sheet_write_range` | spreadsheets | Default | [builtin-sheet-tools.ts](../../packages/runtime/src/builtin-sheet-tools.ts#L154) | PARTIAL: nine successful write receipts and one refused call; receipt `770306de` wrote/read back E2=18; earlier returned #VALUE! cells and final workbook acceptance remains partial | OWNED_WRITE |
| `people_search` | team | Default | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L146) | NOT_RUN | TEAM_READ |
| `team_search` | team | Default | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L99) | NOT_RUN | TEAM_READ |
| `update_preferences` | team | PA | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L214) | NOT_RUN | OWNED_WRITE |
| `todo_start` | todos | Default | [builtin-todo-tools.ts](../../packages/runtime/src/builtin-todo-tools.ts#L36) | PARTIAL: spontaneous onboarding plan `95bb040c` in run `6f4b35fc`; card and To-dos detail survive reload; actual workstream readiness still needs tracking | OWNED_WRITE |
| `todo_step_update` | todos | Default | [builtin-todo-tools.ts](../../packages/runtime/src/builtin-todo-tools.ts#L77) | PARTIAL: four planning steps completed and persisted in `95bb040c`; pending-to-ready workstream correction remains open | OWNED_WRITE |
| `todo_template_propose` | todos | Default | [builtin-todo-tools.ts](../../packages/runtime/src/builtin-todo-tools.ts#L5) | FAILED: runs `f1e84208` and fresh `e023aa1c` refused restricted-source publication; no native template saved; clean conversation alone does not recover | OWNED_WRITE |
| `change_detect` | web | Workflow only | [workflow-tools.ts](../../packages/runtime/src/workflow-tools.ts#L86) | NOT_RUN | RUNTIME_ONLY |
| `deep_water_run_update` | web | Explicit grant | [builtin-integration-tools.ts](../../packages/runtime/src/builtin-integration-tools.ts#L6) | NOT_RUN | OWNED_WRITE |
| `http_fetch` | web | Default | [builtin-tools-sandboxed.ts](../../packages/runtime/src/builtin-tools-sandboxed.ts#L83) | NOT_RUN | TEAM_READ |
| `web_fetch` | web | Default | [builtin-web-tools.ts](../../packages/runtime/src/builtin-web-tools.ts#L49) | PARTIAL — Willow run `6c7ddb89`, five successful receipts including `efc351f8`; one empty result, factual interpretation errors in report | TEAM_READ |
| `web_search` | web | Default | [builtin-web-tools.ts](../../packages/runtime/src/builtin-web-tools.ts#L4) | PASS — Willow run `6c7ddb89`, three successful receipts starting `27e35242`; providers found without tool coaching; report accuracy separately partial | TEAM_READ |
| `state_get` | workflows | Workflow only | [workflow-tools.ts](../../packages/runtime/src/workflow-tools.ts#L10) | NOT_RUN | RUNTIME_ONLY |
| `state_put` | workflows | Workflow only | [workflow-tools.ts](../../packages/runtime/src/workflow-tools.ts#L32) | NOT_RUN | RUNTIME_ONLY |
| `task_set_add_items` | workflows | Default | [builtin-task-set-tools.ts](../../packages/runtime/src/builtin-task-set-tools.ts#L121) | NOT_RUN | OWNED_WRITE |
| `task_set_control` | workflows | Default | [builtin-task-set-tools.ts](../../packages/runtime/src/builtin-task-set-tools.ts#L140) | NOT_RUN | OWNED_WRITE |
| `task_set_create` | workflows | Default | [builtin-task-set-tools.ts](../../packages/runtime/src/builtin-task-set-tools.ts#L99) | NOT_RUN | OWNED_WRITE |
| `task_set_item_read` | workflows | Default | [builtin-task-set-tools.ts](../../packages/runtime/src/builtin-task-set-tools.ts#L87) | NOT_RUN | TEAM_READ |
| `task_set_items` | workflows | Default | [builtin-task-set-tools.ts](../../packages/runtime/src/builtin-task-set-tools.ts#L78) | NOT_RUN | TEAM_READ |
| `task_set_list` | workflows | Default | [builtin-task-set-tools.ts](../../packages/runtime/src/builtin-task-set-tools.ts#L60) | NOT_RUN | TEAM_READ |
| `task_set_processors` | workflows | Default | [builtin-task-set-tools.ts](../../packages/runtime/src/builtin-task-set-tools.ts#L49) | NOT_RUN | TEAM_READ |
| `task_set_read` | workflows | Default | [builtin-task-set-tools.ts](../../packages/runtime/src/builtin-task-set-tools.ts#L67) | NOT_RUN | TEAM_READ |
| `task_set_update` | workflows | Default | [builtin-task-set-tools.ts](../../packages/runtime/src/builtin-task-set-tools.ts#L113) | NOT_RUN | OWNED_WRITE |
| `task_set_update_item` | workflows | Default | [builtin-task-set-tools.ts](../../packages/runtime/src/builtin-task-set-tools.ts#L130) | NOT_RUN | OWNED_WRITE |
| `workflow_create` | workflows | PA, Operator, Live human | [builtin-workflow-authoring-tools.ts](../../packages/runtime/src/builtin-workflow-authoring-tools.ts#L76) | NOT_RUN | OWNED_WRITE |
| `workflow_install` | workflows | PA, Operator, Live human | [builtin-workflow-authoring-tools.ts](../../packages/runtime/src/builtin-workflow-authoring-tools.ts#L128) | NOT_RUN | OWNED_WRITE |
| `workflow_list` | workflows | Default | [builtin-workflow-authoring-tools.ts](../../packages/runtime/src/builtin-workflow-authoring-tools.ts#L59) | NOT_RUN | TEAM_READ |
| `workflow_preview` | workflows | Default | [builtin-workflow-authoring-tools.ts](../../packages/runtime/src/builtin-workflow-authoring-tools.ts#L186) | NOT_RUN | TEAM_READ |
| `workflow_run` | workflows | PA, Operator, Live human | [builtin-workflow-authoring-tools.ts](../../packages/runtime/src/builtin-workflow-authoring-tools.ts#L203) | NOT_RUN | OWNED_WRITE |
| `workflow_run_status` | workflows | Default | [builtin-workflow-authoring-tools.ts](../../packages/runtime/src/builtin-workflow-authoring-tools.ts#L223) | NOT_RUN | TEAM_READ |
| `workflow_transform_preview` | workflows | Default | [builtin-tools.ts](../../packages/runtime/src/builtin-tools.ts#L234) | NOT_RUN | TEAM_READ |
| `workflow_update` | workflows | PA, Operator, Live human | [builtin-workflow-authoring-tools.ts](../../packages/runtime/src/builtin-workflow-authoring-tools.ts#L101) | NOT_RUN | OWNED_WRITE |

## Conditional computer operations

These are additional runtime descriptors, not registered conversational built-ins. Names derive from `worker/src/run/executor-tool-descriptors.ts`, `worker/src/run/coding-session-tools.ts`, and `executor/packages/protocol/src/executor.ts`. Availability requires a paired machine, a reviewed active capability revision and the relevant owner/agent operation grant. Local MCP discovery is routed through `tool_catalog` and program groups; gateway dispatch names are not normal catalog operations.

| Name | Discovery / runtime condition | Status |
| --- | --- | --- |
| `executor_file_list` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_file_read` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_file_write` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_command_run` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_browser_open` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_browser_observe` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_browser_act` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_browser_connected_open` | Implementation only; control-plane disclosure not advertised | NOT_RUN |
| `executor_browser_connected_observe` | Implementation only; control-plane disclosure not advertised | NOT_RUN |
| `executor_browser_connected_act` | Implementation only; control-plane disclosure not advertised | NOT_RUN |
| `executor_coding_launch` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_coding_observe` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_workspace_review` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_workspace_promote` | Human only; never model-facing | NOT_RUN |
| `executor_sandbox_stop` | local-computers; permitted machine/revision | NOT_RUN |
| `executor_mcp_tools` | Program discovery/dispatch gateway; omitted from normal catalog operations | NOT_RUN |
| `executor_mcp_call` | Program discovery/dispatch gateway; omitted from normal catalog operations | NOT_RUN |
| `coding_session_queue` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `coding_session_push` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `coding_session_steer` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `coding_session_close` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `coding_session_interrupt` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `coding_session_list` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `coding_session_review` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `coding_session_send` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `coding_session_start` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `coding_session_wait` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `terminal_session_start` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `terminal_session_read` | local-computers; approved coding/terminal bridge | NOT_RUN |
| `terminal_session_write` | local-computers; approved coding/terminal bridge | NOT_RUN |

## Conditional managed MCP names and dynamic closure

DeepWater's eight brief tools plus legacy `research_start` and DeepCRM's three task follow-ups are statically named. Their model names carry `mcp_` (collision suffixes can apply). Presence in this table does not mean they exist or are entitled in production Full Send.

| Model tool name | Discovery / condition | Status |
| --- | --- | --- |
| `mcp_research_scope_start` | connected-apps; managed DeepWater connection/grant; research_start is legacy | NOT_RUN |
| `mcp_research_scope_reply` | connected-apps; managed DeepWater connection/grant; research_start is legacy | NOT_RUN |
| `mcp_research_scope_get` | connected-apps; managed DeepWater connection/grant; research_start is legacy | NOT_RUN |
| `mcp_research_scope_launch` | connected-apps; managed DeepWater connection/grant; research_start is legacy | NOT_RUN |
| `mcp_research_status` | connected-apps; managed DeepWater connection/grant; research_start is legacy | NOT_RUN |
| `mcp_research_report` | connected-apps; managed DeepWater connection/grant; research_start is legacy | NOT_RUN |
| `mcp_research_cancel` | connected-apps; managed DeepWater connection/grant; research_start is legacy | NOT_RUN |
| `mcp_research_list` | connected-apps; managed DeepWater connection/grant; research_start is legacy | NOT_RUN |
| `mcp_research_start` | connected-apps; managed DeepWater connection/grant; research_start is legacy | NOT_RUN |
| `mcp_crm_task_get` | deep-crm; exposed when a run holds a DeepCRM tool | NOT_RUN |
| `mcp_crm_task_result` | deep-crm; exposed when a run holds a DeepCRM tool | NOT_RUN |
| `mcp_crm_task_cancel` | deep-crm; exposed when a run holds a DeepCRM tool | NOT_RUN |

**Dynamic production closure is pending.** For every evaluated role, capture the run's complete scoped catalog, following every `nextCursor` and each connected-service/computer group. Append each original and exposed tool name, connector/program, role, prerequisites and result. DeepCRM remote operations, other connected MCP service operations, and executor-local programs are not a closed source constant. An empty or failed inventory read is unknown. An app-store listing is not a connected tool, and a server `tools/list` outside the run is not proof the agent can call it.

## Recording outcomes

Use `PASS`, `FAIL`, `BLOCKED`, `NOT_AVAILABLE` or `NOT_RUN` per tool after the initial baseline. Record prompt text verbatim, role, model evidence, team/thread/run ids, source/deploy SHA, tool receipt, screenshot path, persisted resource/version ids, reload result, and issue/fix/retest references. Discovery, execution, displayed data, durable write, and external side effect are separate outcomes. A prerequisite blockage is not success; a failed write followed by convincing prose stays failed.

No build or test ran for this documentation baseline. Source inspection is the only proof captured here; conversational and rendered production evaluations belong to the orchestrator's results.
