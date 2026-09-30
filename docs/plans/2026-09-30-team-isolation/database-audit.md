# Team isolation: database, runtime and worker audit

Audited commit: `9f135a22ca13c2735366fbdc92b43af99a4a1703` (2026-09-30).
Audit only. No application code, migration, database role or production data was changed.
This is input to the combined plan and the required Astra and Kimix reviews.

## Security outcome and confirmed cause

An admitted product operation has exactly one real UOA organisation/team tuple.
Team A content is unavailable while Team B is active even when the same human
belongs to both teams or is the organisation owner/admin. Project/channel/agent
membership and private disclosure remain additional restrictions inside that tuple.
The only inheritance is explicitly classified SSO access and organisation policy.
A team switch is new admission, not a broader union of the caller's memberships.

There are **295 Prisma models / 295 mapped table names and 730 declared owning
foreign-key relation edges**. 123 models have no direct `organizationId`; 258
have no direct `teamId`; 20 of the 37 direct team fields are nullable. Neither
the schema nor migrations implement `ENABLE/FORCE ROW LEVEL SECURITY` or a
`CREATE POLICY`. The one `set_config` guard is channel posting administration,
not tenancy (`20260926220000_channel_announcement_controls`).

`packages/db/src/index.ts:111` returns a singleton ordinary `PrismaClient`,
shared by the API and embedded worker, with no admitted-team context. API and
worker construct native pg pools using the same database URL
(`api/src/lib/server-context.ts:90`, `worker/src/index.ts:46,80`,
`packages/runtime/src/db.ts:3`). Prisma policy hooks therefore cannot cover
the queue, realtime, advisory-lock and native SQL paths on their own.

Production provisions `POSTGRES_USER=nessie` and uses `nessie` for API, worker
and migrations (`infrastructure/compose/docker-compose.prod.yml:34,205,264`;
`redeploy.sh:240`). The official PostgreSQL initialization user is a superuser
on a fresh cluster; live flags/ownership must still be inspected before rollout.
Superuser or `BYPASSRLS` bypasses even `FORCE RLS`, so adding policies while
keeping this connection configuration would not enforce a boundary.
[PostgreSQL row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html).

The current team standard deliberately permits organisation public content,
organisation-wide channel-root projects, synthetic system Teams, per-org global
agents, per-org/user PA homes and owner/admin management across projects. The
new user instruction supersedes these exceptions. `Project.teamId` is only an
expand-phase optional FK while `Team.projectId` points the other way;
`Channel` has independent org/project/team FKs that do not enforce the tuple.
`Agent` permits NULL org/team and unique `(organizationId,systemSlug)` joins
all teams onto one mutable global-agent instance. There is no single safe
filter to add while retaining that data model.

## Exhaustive classification

The table below is mechanically generated from every `model` and `@@map` in
that exact schema, with explicit exceptional classifications. **T is the default**:
being personal, system-managed, background-only, archived or nullable-scoped is
never an exception to team isolation. Every row needs either exact canonical
team ownership or a named non-content broker; no uncovered model is acceptable.

| Class | Target authority / RLS contract |
|---|---|
| T | Product content/config/state, including team-private personal data: exact non-null org + real team for every new write; legacy unknown-team rows denied. Principal/project/audience restrictions are additional. |
| D | Real-team binding directory: UOA remains authority; stable local reference, direct org binding and exact team. Directory switching uses narrow live-UOA broker, not content-table access. |
| I | Authentication/SSO/physical device registration only: issuer-owned, subject/session/capability restricted, no product-content enumeration. SSO membership projections must not become durable authority. |
| O | Explicit inherited organisation access/policy only: exact org and typed allowlisted projection. Never a rule that permits org-wide product-content reads. |
| G | Public code/catalogue/platform metadata or operational state: specific broker/public descriptor projection; no member generic access to operational or secret tables. |
| M | Existing table mixes policy/public descriptors with private product rows: add explicit discriminator or split coherent stores/projections. Policy rows may inherit narrowly; content/config/agent/instance rows use T. Ambiguity defaults to denied, not org-shared. |
| Q | Pre-auth/opaque dispatch/vault state requires explicit owner/capability. Once bound to product data, exact team is mandatory; unresolved historical rows quarantined. No generic unscoped runtime client. |
| X | Existing cross-team resource-share control conflicts with strict boundary. Keep audit metadata inaccessible, revoke/quarantine effective cross-team content grants; no source-or-recipient-team content policy. |

Physical session/device metadata is not permission to share personal product
connections, linked accounts, subscriptions, machines' sessions, browsers,
mailboxes or private agent data across teams. Those are T. O/M are not broad
exceptions: the combined plan must freeze an exact allowlist of inherited
policy fields/operations before implementation. If a purported inherited row
contains user-authored text/content, it is T until reviewed otherwise.

The final column records the **current schema's potential binding path**, not
proof that it is consistent. A direct team field can name a synthetic team;
a parent chain can disagree with another parent; an organisation-only row is
unassignable without additional provenance. All such cases require audited
migration, not a default to the active/newest/oldest team.

| # | Model / SQL table | Class | Current binding and required treatment |
|---|---|---|---|
| 1 | `User` / `users` | I | avatarAttachment→Attachment. Stable subject/reference only for UOA; durable profile/password mirror is an existing authority gap. |
| 2 | `PlatformBanner` / `platform_banners` | G | No declared relational tenant binding. Dedicated control/descriptor operation; no general content privilege. |
| 3 | `PlatformNewsArticle` / `platform_news_articles` | G | No declared relational tenant binding. Dedicated control/descriptor operation; no general content privilege. |
| 4 | `PlatformNewsImage` / `platform_news_images` | G | article→PlatformNewsArticle. Dedicated control/descriptor operation; no general content privilege. |
| 5 | `PlatformNewsReadState` / `platform_news_read_states` | G | userId. Global public-news receipt by principal only; never user team activity. |
| 6 | `PushRegistrationGeneration` / `push_registration_generations` | G | No declared relational tenant binding. Dedicated control/descriptor operation; no general content privilege. |
| 7 | `RefreshToken` / `refresh_tokens` | I | userId. Dedicated control/descriptor operation; no general content privilege. |
| 8 | `AuthSession` / `auth_sessions` | I | userId. Dedicated control/descriptor operation; no general content privilege. |
| 9 | `UoaSessionCredential` / `uoa_session_credentials` | I | userId, organizationId, teamId. Dedicated control/descriptor operation; no general content privilege. |
| 10 | `UoaTeamSwitchIntent` / `uoa_team_switch_intents` | I | userId, sourceOrganizationId, sourceTeamId. Dedicated control/descriptor operation; no general content privilege. |
| 11 | `Organization` / `organizations` | O | logoAttachment→Attachment. Stable externalOrgId + explicit inherited policy/branding; no org-wide product content. |
| 12 | `IntegratedProduct` / `integrated_products` | G | mcpCatalogEntry→McpCatalogEntry. Dedicated control/descriptor operation; no general content privilege. |
| 13 | `ProductAccountLink` / `product_account_links` | T | organizationId, userId. Current unique(org,user,productSlug) joins teams; team+owner binding. |
| 14 | `ProductTeamEnablement` / `product_team_enablements` | T | organizationId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 15 | `ProductIntegrationRun` / `product_integration_runs` | T | organizationId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 16 | `OrganizationMember` / `organization_members` | I | organizationId, userId. Dedicated control/descriptor operation; no general content privilege. |
| 17 | `Project` / `projects` | T | organizationId, teamId?. Require one real team for new writes, including per-team channel roots; audited legacy NULL is quarantined. |
| 18 | `TaskFieldDefinition` / `task_field_definitions` | T | projectId, organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 19 | `Board` / `boards` | T | projectId, organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 20 | `ResourceShare` / `resource_shares` | X | scope, sourceOrganizationId, sourceTeamId, projectId, recipientOrganizationId, recipientTeamId. No OR(source team, recipient team) content bypass; revoke/quarantine cross-team effective grants under strict contract. |
| 21 | `BoardSharePublication` / `board_share_publications` | T | projectId, sourceOrganizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 22 | `BoardSharedField` / `board_shared_fields` | T | projectId, sourceOrganizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 23 | `BoardSharedIteration` / `board_shared_iterations` | T | projectId, sourceOrganizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 24 | `BoardSharedResource` / `board_shared_resources` | T | projectId, sourceOrganizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 25 | `BoardWatcher` / `board_watchers` | T | organizationId, userId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 26 | `BoardWatchNotification` / `board_watch_notifications` | T | task→Task. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 27 | `BoardColumn` / `board_columns` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 28 | `TaskBoardPlacement` / `task_board_placements` | T | task→Task; board→Board; column→BoardColumn. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 29 | `BoardSourceConnection` / `board_source_connections` | T | organizationId, ownerUserId. Current unique(org,owner,provider,account,tenant) joins teams; per-team credential connection. |
| 30 | `BoardSourceConnectionCredential` / `board_source_connection_credentials` | T | connection→BoardSourceConnection. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 31 | `BoardSourceOAuthState` / `board_source_oauth_states` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 32 | `BoardSource` / `board_sources` | T | projectId, organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 33 | `TaskExternalLink` / `task_external_links` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 34 | `TaskLabel` / `task_labels` | T | organizationId, projectId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 35 | `TaskType` / `task_types` | T | organizationId, projectId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 36 | `TaskLabelLink` / `task_label_links` | T | task→Task; label→TaskLabel. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 37 | `TaskComment` / `task_comments` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 38 | `TaskExternalAsset` / `task_external_assets` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 39 | `BoardSourceIdentityLink` / `board_source_identity_links` | T | organizationId, userId?. External project-source identities are product data, not UOA identity; per-team mapping. |
| 40 | `Iteration` / `iterations` | T | projectId, organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 41 | `ProjectMember` / `project_members` | T | projectId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 42 | `Team` / `teams` | D | projectId. Add direct organizationId; real UOA team id is boundary; retire synthetic system teams. |
| 43 | `TeamInferenceModelAvailability` / `team_inference_model_availability` | T | teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 44 | `TeamMember` / `team_members` | I | teamId, userId. Dedicated control/descriptor operation; no general content privilege. |
| 45 | `Channel` / `channels` | T | organizationId, projectId, teamId. org/project/team composite consistency; teamId must be real owning team. |
| 46 | `ChannelMember` / `channel_members` | T | userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 47 | `Thread` / `threads` | T | channel→Channel; agent→Agent; startedBy→User. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 48 | `ThreadReadState` / `thread_read_states` | T | userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 49 | `MessageConversationReadState` / `message_conversation_read_states` | T | userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 50 | `UserAlert` / `user_alerts` | T | organizationId, userId, projectId?. Content-derived references exact team; SSO policy-only alerts can use explicit content-free control projection. |
| 51 | `AnnouncementDelivery` / `announcement_deliveries` | T | message→Message; recipientUser→User. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 52 | `ThreadStreamEvent` / `thread_stream_events` | T | thread→Thread. Thread/channel team; pg publish/replay/ref resolution inherits exact team. |
| 53 | `RealtimeEvent` / `realtime_events` | T | organizationId. Add org/team; team audience/replay even with NULL channel; do not reuse org event lane for content. |
| 54 | `RealtimePruneState` / `realtime_prune_state` | G | No declared relational tenant binding. Dedicated control/descriptor operation; no general content privilege. |
| 55 | `UserPresence` / `user_presence` | T | userId, organizationId. PK(userId) currently merges orgs/teams; use principal+org+team, do not carry team activity across switches. |
| 56 | `UserPushSurfacePresence` / `user_push_surface_presence` | T | userId, organizationId, projectId?. Per team/client + exact destination; current unique(userId,clientId) insufficient. |
| 57 | `UserStatus` / `user_statuses` | T | organizationId, userId. Per team product state; dates/rules cannot remain org+user global. |
| 58 | `UserStatusSchedule` / `user_status_schedules` | T | status→UserStatus. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 59 | `UserStatusRule` / `user_status_rules` | T | scope, projectId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 60 | `Message` / `messages` | T | userId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 61 | `MessageEmbedding` / `message_embeddings` | T | message→Message. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 62 | `MessageBasisScope` / `message_basis_scopes` | T | organizationId, scopeType, scopeId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 63 | `RunCheckpointDisclosureSource` / `run_checkpoint_disclosure_sources` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 64 | `ThoughtDisclosureSource` / `thought_disclosure_sources` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 65 | `MessageDisclosureSource` / `message_disclosure_sources` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 66 | `DisclosureGrant` / `disclosure_grants` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 67 | `ScopeDisclosureGrant` / `scope_disclosure_grants` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 68 | `RunBasisScope` / `run_basis_scopes` | T | organizationId, scopeType, scopeId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 69 | `MessageThreadFollow` / `message_thread_follows` | T | userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 70 | `MessageReaction` / `message_reactions` | T | userId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 71 | `Favorite` / `favorites` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 72 | `Agent` / `agents` | T | ownerUserId?, organizationId?, projectId?, teamId?. All ordinary, PA, global and external-agent instances are per real team; NULL-org/team legacy quarantined. |
| 73 | `AgentSpecialist` / `agent_specialists` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 74 | `AgentSpecialistGraphRevision` / `agent_specialist_graph_revisions` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 75 | `AgentDelegation` / `agent_delegations` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 76 | `OutcomeJob` / `outcome_jobs` | T | organizationId, projectId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 77 | `OutcomeJobSetupRevision` / `outcome_job_setup_revisions` | T | job→OutcomeJob; proposedByAgent→Agent; proposedByRun→Run. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 78 | `OutcomeJobSpecialist` / `outcome_job_specialists` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 79 | `OutcomeJobConfiguredAgent` / `outcome_job_configured_agents` | T | job→OutcomeJob; agent→Agent. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 80 | `OutcomeJobAccessBlock` / `outcome_job_access_blocks` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 81 | `OutcomeJobArtifact` / `outcome_job_artifacts` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 82 | `InferenceProvider` / `inference_providers` | M | organizationId. Allowlisted org model/provider governance only; private credential/config fields not member-readable. |
| 83 | `InferenceCredentialBinding` / `inference_credential_bindings` | M | organizationId. Issuer/broker-owned org inference auth only if deliberate inherited policy; private product credentials team-bound. |
| 84 | `InferenceModel` / `inference_models` | M | organizationId. Allowlisted org model availability/policy only; no agent history/tool results. |
| 85 | `InferenceRoutingProfile` / `inference_routing_profiles` | M | organizationId. Allowlisted org model policy or team-authored profile; team prompts/config must not widen through org default. |
| 86 | `InferenceRoutingProfileRevision` / `inference_routing_profile_revisions` | M | organizationId. Same discriminator as profile; frozen private revision exact team. |
| 87 | `AgentBinding` / `agent_bindings` | T | agent→Agent; channel→Channel. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 88 | `Run` / `runs` | T | modelSubscription→ModelSubscription; agent→Agent; thread→Thread. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 89 | `AgentCard` / `agent_cards` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 90 | `AgentAppConnectionRequest` / `agent_app_connection_requests` | T | organizationId, scopeType?, scopeId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 91 | `AgentHandoffRequest` / `agent_handoff_requests` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 92 | `RunCheckpoint` / `run_checkpoints` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 93 | `RunToolEffect` / `run_tool_effects` | T | run→Run. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 94 | `RunDocumentSession` / `run_document_sessions` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 95 | `RunDocumentChunk` / `run_document_chunks` | T | session→RunDocumentSession. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 96 | `RunThinkingChunk` / `run_thinking_chunks` | T | run→Run. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 97 | `RunThreadPendingMessage` / `run_thread_pending_messages` | T | agent→Agent; thread→Thread; message→Message. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 98 | `AgentTrigger` / `agent_triggers` | T | agent→Agent; workflowInstallation→WorkflowInstallation; targetChannel→Channel. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 99 | `AgentTriggerDelivery` / `agent_trigger_deliveries` | T | trigger→AgentTrigger. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 100 | `AgentTriggerSubjectThread` / `agent_trigger_subject_threads` | T | trigger→AgentTrigger; thread→Thread. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 101 | `AgentTicketWork` / `agent_ticket_work` | T | organizationId, projectId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 102 | `AgentReminder` / `agent_reminders` | T | agent→Agent; thread→Thread; work→AgentTicketWork. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 103 | `Plan` / `plans` | T | organizationId, projectId?, teamId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 104 | `AgentTodoTemplate` / `agent_todo_templates` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 105 | `AgentTodo` / `agent_todos` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 106 | `AgentTodoStep` / `agent_todo_steps` | T | todo→AgentTodo. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 107 | `PlanStep` / `plan_steps` | T | No declared relational tenant binding. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 108 | `AgentMailboxMessage` / `agent_mailbox_messages` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 109 | `WorkflowTemplate` / `workflow_templates` | T | organizationId. Team-authored template, not global blueprint; library discovery cannot use org alone. |
| 110 | `WorkflowInstallation` / `workflow_installations` | T | organizationId, projectId?, teamId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 111 | `WorkflowStateEntry` / `workflow_state_entries` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 112 | `WorkflowRun` / `workflow_runs` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 113 | `WorkflowStepRun` / `workflow_step_runs` | T | workflowRun→WorkflowRun; assignedAgent→Agent; agentRun→Run. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 114 | `ExecutionEnvironmentTemplate` / `execution_environment_templates` | T | organizationId, projectId?, teamId?. Org-only scope is product content/config; exact team unless immutable code descriptor. |
| 115 | `ExecutionEnvironmentInstance` / `execution_environment_instances` | T | organizationId, projectId?, teamId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 116 | `ExecutionRunner` / `execution_runners` | G | organizationId?. Operational registry only; return capacity/ids through broker, leases/output/history remain team data. |
| 117 | `ExecutionLease` / `execution_leases` | T | instance→ExecutionEnvironmentInstance; runner→ExecutionRunner. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 118 | `ExecutionUsageLedger` / `execution_usage_ledger` | T | organizationId, projectId?, teamId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 119 | `ResourceLock` / `resource_locks` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 120 | `ToolRegistryEntry` / `tool_registry_entries` | M | organizationId?. Immutable public builtin descriptors vs private team MCP/tool/bundle entries; no org-only discovery of private entries. |
| 121 | `McpCatalogEntry` / `mcp_catalog_entries` | M | organizationId?, ownerUserId?. Global public catalogue descriptors vs team-authored/private entries require explicit kind and narrow projections. |
| 122 | `McpCatalogOrganizationLock` / `mcp_catalog_organization_locks` | O | organizationId. Dedicated control/descriptor operation; no general content privilege. |
| 123 | `McpRegistrySyncRun` / `mcp_registry_sync_runs` | G | No declared relational tenant binding. Dedicated control/descriptor operation; no general content privilege. |
| 124 | `McpServerHealth` / `mcp_server_health` | M | catalogEntry→McpCatalogEntry. Public catalogue health only global; private entry/instance health exact team. |
| 125 | `McpServerInstance` / `mcp_server_instances` | T | organizationId, scopeType, scopeId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 126 | `McpServerCredentialOverride` / `mcp_server_credential_overrides` | T | instance→McpServerInstance. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 127 | `ToolBundle` / `tool_bundles` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 128 | `ToolGrant` / `tool_grants` | M | tool→ToolRegistryEntry; agent→Agent. Role-based inherited restriction vs agent-specific team grant require typed discriminator and same-team agent/tool. |
| 129 | `TemporaryContextSession` / `temporary_context_sessions` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 130 | `Task` / `tasks` | T | organizationId, projectId?, ownerUserId?. Org-only/project-null/default-board/private tasks still exact team, then existing owner/audience permissions. |
| 131 | `TaskEmbedding` / `task_embeddings` | T | task→Task. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 132 | `TaskChecklist` / `task_checklists` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 133 | `TaskChecklistStep` / `task_checklist_steps` | T | checklist→TaskChecklist. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 134 | `TaskEvent` / `task_events` | T | task→Task. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 135 | `ToolCall` / `tool_calls` | T | run→Run; executorBinding→ExecutorBinding. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 136 | `QueueJob` / `queue_jobs` | Q | No declared relational tenant binding. Add indexed org/team envelope + parent/subject identity and authenticated admission; privileged claim is metadata-only. |
| 137 | `Executor` / `executors` | T | organizationId, projectId?, pairingTeamId?. Bind pairing/resource to exact real team; machine identity metadata broker must never expose another team session. |
| 138 | `ExecutorTeamAccess` / `executor_team_access` | T | teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 139 | `ExecutorProjectAccess` / `executor_project_access` | T | projectId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 140 | `ExecutorHostSession` / `executor_host_sessions` | T | executor→Executor. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 141 | `ExecutorHostSessionShare` / `executor_host_session_shares` | T | userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 142 | `ExecutorPairingCode` / `executor_pairing_codes` | Q | executor→Executor. Unbound code is issuer-owned auth state; bound pairing records exact team before resource creation. |
| 143 | `ExecutorEnrollment` / `executor_enrollments` | T | executor→Executor. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 144 | `ExecutorCapabilityRevision` / `executor_capability_revisions` | T | executor→Executor; reviewedBy→User. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 145 | `ExecutorPrivateAssignment` / `executor_private_assignments` | T | userId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 146 | `ExecutorAgentOperationGrant` / `executor_agent_operation_grants` | T | executor→Executor; agent→Agent; updatedBy→User. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 147 | `ExecutorSession` / `executor_sessions` | T | executor→Executor; run→Run; controlLeaseUser→User. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 148 | `ExecutorBinding` / `executor_bindings` | T | executor→Executor; capabilityRevision→ExecutorCapabilityRevision; run→Run. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 149 | `ExecutorConversationLease` / `executor_conversation_leases` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 150 | `ExecutorCodingSessionCloseRequest` / `executor_coding_session_close_requests` | T | executor→Executor; requestedBy→User. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 151 | `ExecutorAvailabilityCandidate` / `executor_availability_candidates` | T | projectId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 152 | `ExecutorStandingPolicy` / `executor_standing_policies` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 153 | `ExecutorStandingPolicyExecutor` / `executor_standing_policy_executors` | T | policy→ExecutorStandingPolicy; executor→Executor. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 154 | `ExecutorStandingPolicyDailySpend` / `executor_standing_policy_daily_spend` | T | policy→ExecutorStandingPolicy. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 155 | `ExecutorCommand` / `executor_commands` | T | binding→ExecutorBinding; queueJob→QueueJob; toolCall→ToolCall. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 156 | `ExecutorContinuation` / `executor_continuations` | T | executor→Executor; binding→ExecutorBinding; actor→User. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 157 | `ExecutorDaemonChallenge` / `executor_daemon_challenges` | T | executor→Executor. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 158 | `PolicyRule` / `policy_rules` | M | organizationId, scope, scopeId. Org access restrictions allowlisted; team/project/channel policies exact team and cannot grant wider content access. |
| 159 | `PolicyBinding` / `policy_bindings` | M | policyRule→PolicyRule. Derive policy discriminator; actor binding cannot cross team content context. |
| 160 | `ApprovalRequest` / `approval_requests` | T | organizationId, projectId?, teamId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 161 | `AuditLog` / `audit_logs` | T | organizationId, projectId?, teamId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 162 | `TokenLedgerEvent` / `token_ledger_events` | T | organizationId, userId?, projectId?, teamId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 163 | `Budget` / `budgets` | M | organizationId, scopeType, scopeId. Org caps may inherit; team/project policy rows exact team; reservations and usage are team data. |
| 164 | `BudgetAlert` / `budget_alerts` | T | organizationId, scopeType, scopeId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 165 | `BudgetReservation` / `budget_reservations` | T | organizationId, scopeType, scopeId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 166 | `ModelPricingProfile` / `model_pricing_profiles` | M | organizationId. Operational price catalogue only, not customer billing or team usage; no broad telemetry projection. |
| 167 | `ConnectorUsageEvent` / `connector_usage_events` | T | organizationId, userId?, projectId?, teamId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 168 | `StorageUsageEvent` / `storage_usage_events` | T | organizationId, projectId?, teamId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 169 | `Thought` / `thoughts` | T | organizationId, projectId?, teamId?, userId?. No org-scoped shared memory; team boundary first, audience/user/agent disclosure second. |
| 170 | `KnowledgeSpace` / `knowledge_spaces` | T | organizationId, projectId, teamId?, userId?. Every home, including PA/private/global agent, exact team; private audience remains additional. |
| 171 | `KnowledgeSpaceMember` / `knowledge_space_members` | T | userId?, organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 172 | `KnowledgePage` / `knowledge_pages` | T | organizationId, projectId, teamId?, userId?. space/team/project/task/parent/version relationships consistent; published/draft content same team. |
| 173 | `SpreadsheetHead` / `spreadsheet_heads` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 174 | `SpreadsheetOpBatch` / `spreadsheet_op_batches` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 175 | `KnowledgePageShare` / `knowledge_page_shares` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 176 | `KnowledgePageVersion` / `knowledge_page_versions` | T | page→KnowledgePage. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 177 | `KnowledgeDocumentEvidence` / `knowledge_document_evidence` | T | version→KnowledgePageVersion. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 178 | `AgentCoreDocument` / `agent_core_documents` | T | agent→Agent; page→KnowledgePage. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 179 | `PersonalAgentCoreOverlay` / `personal_agent_core_overlays` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 180 | `RunCoreDocumentSnapshot` / `run_core_document_snapshots` | T | run→Run; version→KnowledgePageVersion. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 181 | `AgentCoreDocumentMigration` / `agent_core_document_migrations` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 182 | `KnowledgePageVersionBasisScope` / `knowledge_page_version_basis_scopes` | T | organizationId, scopeType, scopeId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 183 | `KnowledgePageVersionDisclosureSource` / `knowledge_page_version_disclosure_sources` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 184 | `KnowledgePageChunk` / `knowledge_page_chunks` | T | organizationId, projectId, teamId?, userId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 185 | `KnowledgePageLink` / `knowledge_page_links` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 186 | `PageLabel` / `page_labels` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 187 | `KnowledgePageAnnotation` / `knowledge_page_annotations` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 188 | `KnowledgePageAnnotationReaction` / `knowledge_page_annotation_reactions` | T | organizationId, userId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 189 | `ThoughtReasoning` / `thought_reasonings` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 190 | `ThoughtLink` / `thought_links` | T | source→Thought; target→Thought. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 191 | `ThoughtAuditLog` / `thought_audit_logs` | T | thought→Thought. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 192 | `ThoughtRecall` / `thought_recalls` | T | thought→Thought. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 193 | `Call` / `calls` | T | channel→Channel; startedBy→User; createdViaAgent→Agent. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 194 | `CallInvite` / `call_invites` | T | userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 195 | `CallParticipant` / `call_participants` | T | userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 196 | `McpOAuthSecret` / `mcp_oauth_secret` | Q | No declared relational tenant binding. Opaque ref is not authority; bind each encrypted secret to owning team/instance or issuer-owned auth capability. |
| 197 | `Secret` / `secrets` | T | organizationId, scopeType, scopeId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 198 | `SecretGrant` / `secret_grants` | T | secret→Secret. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 199 | `ProductWebhookSecret` / `product_webhook_secrets` | Q | organizationId. Org-only shared verifier currently; use team-scoped verification or non-content broker that returns exact target team. |
| 200 | `McpOAuthState` / `mcp_oauth_states` | Q | No declared relational tenant binding. Bind opaque state to principal, exact org/team, instance and one-use callback before redirect. |
| 201 | `McpOAuthClient` / `mcp_oauth_clients` | M | organizationId. Registration metadata/issuer operation only; team-owned client customization and credentials exact team. |
| 202 | `Attachment` / `attachments` | T | organizationId. Add team for unattached uploads; every content owner and avatar ref consistent; bytes authorized through FileService. |
| 203 | `Feedback` / `feedback` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 204 | `DeviceToken` / `device_tokens` | I | organizationId, userId. Physical push credential/subject device registry only; team content access uses team-scoped alert job. |
| 205 | `WebPushSubscription` / `web_push_subscriptions` | I | organizationId, userId. Physical subject subscription registry only; no team content in payload before team authorization. |
| 206 | `PushCredential` / `push_credentials` | G | No declared relational tenant binding. Dedicated control/descriptor operation; no general content privilege. |
| 207 | `PushDelivery` / `push_deliveries` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 208 | `PushSendClaim` / `push_send_claims` | Q | organizationId. Target alert/message scope must bind team; opaque delivery claim cannot confer org-wide read. |
| 209 | `CommsConnection` / `comms_connections` | T | organizationId, ownerUserId. Per-team+owner connected product account; no automatic carry into new team. |
| 210 | `GmailDraftAction` / `gmail_draft_actions` | T | organizationId, ownerUserId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 211 | `SendAuthorizationGrant` / `send_authorization_grants` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 212 | `CommsConnectionCredential` / `comms_connection_credentials` | T | connection→CommsConnection. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 213 | `CommsOAuthState` / `comms_oauth_states` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 214 | `CommsResource` / `comms_resources` | T | connection→CommsConnection. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 215 | `CommsSyncJob` / `comms_sync_jobs` | T | connection→CommsConnection; resource→CommsResource. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 216 | `CommsEvent` / `comms_events` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 217 | `CommsSubscription` / `comms_subscriptions` | T | connection→CommsConnection; resource→CommsResource. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 218 | `BootstrapToken` / `bootstrap_tokens` | G | No declared relational tenant binding. Dedicated control/descriptor operation; no general content privilege. |
| 219 | `RateLimitBucket` / `rate_limit_buckets` | G | No declared relational tenant binding. Dedicated control/descriptor operation; no general content privilege. |
| 220 | `Dashboard` / `dashboards` | T | organizationId, projectId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 221 | `DashboardDataSource` / `dashboard_data_sources` | T | organizationId. Org-only source currently; add team, cannot reuse material/data across dashboards in different teams. |
| 222 | `DashboardDataset` / `dashboard_datasets` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 223 | `DashboardSourceMaterial` / `dashboard_source_materials` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 224 | `DashboardWidget` / `dashboard_widgets` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 225 | `DashboardWidgetSnapshot` / `dashboard_widget_snapshots` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 226 | `DashboardVersion` / `dashboard_versions` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 227 | `DashboardDelta` / `dashboard_deltas` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 228 | `DashboardGrant` / `dashboard_grants` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 229 | `DashboardEmbedPlacement` / `dashboard_embed_placements` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 230 | `AgentMailbox` / `agent_mailboxes` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 231 | `EmailDomain` / `email_domains` | M | organizationId. Domain verification is operational policy only; mailbox/address/history belong to team; content-free broker. |
| 232 | `EmailConversation` / `email_conversations` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 233 | `EmailMessage` / `email_messages` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 234 | `EmailSuppression` / `email_suppressions` | G | No declared relational tenant binding. Global delivery-safety registry; no member-facing address enumeration, bounded send check only. |
| 235 | `VoiceInstallation` / `voice_installations` | I | organizationId, userId. Physical authenticated device installation only; live session/tool/transcript exact team. |
| 236 | `VoiceDeviceCredential` / `voice_device_credentials` | T | organizationId, userId, projectId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 237 | `VoiceSession` / `voice_sessions` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 238 | `ModelSubscription` / `model_subscriptions` | T | organizationId, userId. Product linkage/selection is team+owner; physical provider credential may only be reused through explicit issuer capability. |
| 239 | `ModelSubscriptionCredential` / `model_subscription_credentials` | T | subscription→ModelSubscription. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 240 | `ModelSubscriptionVaultTombstone` / `model_subscription_vault_tombstones` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 241 | `ModelSubscriptionAuthState` / `model_subscription_auth_states` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 242 | `ScopedSetting` / `scoped_settings` | M | organizationId, scope, teamId?, userId?. Only explicit org policy may inherit; team/person product values exact team plus principal; no NULL-team wildcard. |
| 243 | `LocalInferenceHost` / `local_inference_hosts` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 244 | `LocalInferenceHostSequence` / `local_inference_host_sequences` | T | No declared relational tenant binding. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 245 | `LocalInferencePolicyVersion` / `local_inference_policy_versions` | M | organizationId. Org policy invalidation counter only; no host/run content; team binding revisions remain team data. |
| 246 | `AgentLocalInferenceBinding` / `agent_local_inference_bindings` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 247 | `LocalInferenceChallenge` / `local_inference_challenges` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 248 | `LocalInferenceAttempt` / `local_inference_attempts` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 249 | `LocalInferenceFrame` / `local_inference_frames` | T | No declared relational tenant binding. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 250 | `CloudBrowserConnection` / `cloud_browser_connections` | T | organizationId, scope, teamId?, userId?, projectId?. Existing org/shared scope must become exact team; user/project restrictions are additional. |
| 251 | `CloudBrowserSession` / `cloud_browser_sessions` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 252 | `BrowserPersonalAccessGrant` / `browser_personal_access_grants` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 253 | `BrowserCookieImport` / `browser_cookie_imports` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 254 | `AgentBrowser` / `agent_browsers` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 255 | `AgentBrowserTab` / `agent_browser_tabs` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 256 | `AgentBrowserLogin` / `agent_browser_logins` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 257 | `MailboxConnection` / `mailbox_connections` | T | organizationId, ownerUserId?, teamId?. Even personal owner-only connections are team-bound; ownerUserId is additional privacy, not team exemption. |
| 258 | `MailboxSendAction` / `mailbox_send_actions` | T | organizationId, ownerUserId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 259 | `MailboxConnectionCredential` / `mailbox_connection_credentials` | T | connection→MailboxConnection. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 260 | `MailboxConnectionAgentAccess` / `mailbox_connection_agent_access` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 261 | `VoiceToolCall` / `voice_tool_calls` | T | session→VoiceSession. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 262 | `AutomaticMembershipDomain` / `automatic_membership_domains` | O | organizationId. Dedicated control/descriptor operation; no general content privilege. |
| 263 | `AutomaticMembershipRule` / `automatic_membership_rules` | T | teamId. Target real team access-policy row; UOA authorizes each grant; no local role authority. |
| 264 | `AutomaticMembershipGrant` / `automatic_membership_grants` | O | rule→AutomaticMembershipRule. SSO grant receipt under policy control, subject-private; not authoritative TeamMember record. |
| 265 | `AutomaticMembershipReconciliation` / `automatic_membership_reconciliations` | O | domain→AutomaticMembershipDomain. Org access relay control only; not permission to inspect product content in all teams. |
| 266 | `AgentAuthorizationRequest` / `agent_authorization_requests` | Q | approvedByUser→User. Pre-auth device state readable only by hash/capability; approved credential binds exact team. |
| 267 | `AgentAccessCredential` / `agent_access_credentials` | T | organizationId, userId, projectId, teamId?. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 268 | `LocalInferenceResource` / `local_inference_resources` | T | organizationId. Custodian-owned hardware metadata does not grant cross-team runs; admissions must bind exact run/team. |
| 269 | `InferenceResourceAdmission` / `inference_resource_admissions` | T | resource→LocalInferenceResource. Resource/host/run/attempt relationships same team; broker only bounded lease/control metadata. |
| 270 | `TaskSet` / `task_sets` | T | organizationId, ownerUserId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 271 | `TaskSetItem` / `task_set_items` | T | taskSet→TaskSet. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 272 | `TaskSetAttempt` / `task_set_attempts` | T | item→TaskSetItem. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 273 | `TaskSetItemRevision` / `task_set_item_revisions` | T | item→TaskSetItem. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 274 | `TaskSetStep` / `task_set_steps` | T | attempt→TaskSetAttempt. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 275 | `AgentConversationSuggestions` / `agent_conversation_suggestions` | T | organizationId, userId. PK org+user+agent requires per-team agent; add team in provenance/cache identities. |
| 276 | `CommsEndpoint` / `comms_endpoints` | T | organizationId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 277 | `CommsEndpointGrant` / `comms_endpoint_grants` | T | userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 278 | `CommsStream` / `comms_streams` | T | endpoint→CommsEndpoint; identity→CommsContactIdentity. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 279 | `CommsConversation` / `comms_conversations` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 280 | `CommsConversationStream` / `comms_conversation_streams` | T | conversation→CommsConversation; stream→CommsStream. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 281 | `CommsMessage` / `comms_messages` | T | conversation→CommsConversation; stream→CommsStream. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 282 | `CommsActivity` / `comms_activities` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 283 | `CommsMetaPageConnection` / `comms_meta_page_connections` | T | organizationId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 284 | `CommsMetaPageCredential` / `comms_meta_page_credentials` | T | connection→CommsMetaPageConnection. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 285 | `CommsMetaComment` / `comms_meta_comments` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 286 | `CommsMetaConnectSession` / `comms_meta_connect_sessions` | T | organizationId, userId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 287 | `CommsEndpointAgentAccess` / `comms_endpoint_agent_access` | T | organizationId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 288 | `CommsCrmAuthority` / `comms_crm_authorities` | T | organizationId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 289 | `CommsContact` / `comms_contacts` | T | organizationId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 290 | `CommsContactIdentity` / `comms_contact_identities` | T | organizationId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 291 | `CommsContactNameEmbedding` / `comms_contact_name_embeddings` | T | identity→CommsContactIdentity. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 292 | `CommsContactRecordLink` / `comms_contact_record_links` | T | contact→CommsContact; authority→CommsCrmAuthority. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 293 | `CommsContactSuggestion` / `comms_contact_suggestions` | T | organizationId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 294 | `CommsContactJudgement` / `comms_contact_judgements` | T | organizationId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |
| 295 | `CommsContactMerge` / `comms_contact_merges` | T | organizationId, teamId. Exact team of all content parents; enforce every cross-reference, not only first parent. |

Classification totals: **D: 1**, **G: 13**, **I: 10**, **M: 17**, **O: 5**, **Q: 7**, **T: 241**, **X: 1**. Total **295**.
## SQL-only objects and drift

There are 305 historical `CREATE TABLE` names in committed migrations. Eleven
names do not match current model maps, and **each is retired or renamed**:

| Historical name | Current disposition |
|---|---|
| `agent_categories`, `agent_category_agents` | Dropped by `20260414173000_remove_agent_categories`. |
| `inference_capability_overrides`, `tool_mediator_profiles`, `inference_eval_suites`, `inference_eval_runs` | Dropped by `20260530210000_remove_dead_inference_subsystems`. |
| `organization_budgets` | Dropped/replaced by `20260530180000_budgets_scoped`. |
| `uoa_workspace_switch_intents` | Renamed to mapped `uoa_team_switch_intents` by `20260903150000_workspace_to_team_vocabulary`. |
| `demonstrations`, `demonstration_steps` | Dropped by `20260927120000_remove_routine_recording`. |
| `comms_customer_links` | Dropped/replaced by `20260928190000_comms_contact_identities`. |

`_prisma_migrations` is an additional migrator-owned bookkeeping table; runtime
gets no table access. `pgvector` extension objects are not product stores.
Migration SQL also owns partial uniqueness/poll indexes, vector columns/search
functions and lifecycle/disclosure/agent/board/executor guard triggers. All must
remain effective under new roles. No persistent CREATE VIEW/MATERIALIZED VIEW
was found by the source scan. Before rollout compare actual `pg_class`,
`pg_namespace`, `pg_policy`, `pg_roles`, relation owners/ACLs, partitions,
views, functions and default privileges to the source manifest. Unknown live
objects receive no runtime grant and cannot be ignored. Source inspection is
not a live database ownership audit.

Memory SQL is especially sensitive: `scoped_thought_candidates`,
`match_thoughts_scoped`, `match_thoughts_lexical`, `match_thoughts_hybrid`,
`match_thoughts_in_scopes`, audience compatibility/member functions and
`thought_outcome_score` are declared/redefined across memory migrations.
Their current definitions must use the same admitted team, run as invoker where
possible and expose no SECURITY DEFINER content bypass. Search/vector/lexical
queries, counts, candidate metadata, ranking and embeddings are content too.
`worker/src/control/knowledge-embed.ts:47`, `message-embed.ts:90` and
`task-embed.ts:72` currently use org-level checks; every embed/store/retrieve
path must be exact-team and preserve narrower disclosure/privacy gates.

## Canonical ownership and relational integrity

Complete the existing Team/Project inversion instead of introducing a second
permanent team hierarchy. Add `Team.organizationId` with a direct stable
organisation reference. Real UOA-bound Team rows retain stable external ids;
UOA names/profiles/membership stay API-authoritative. Require one real
`Project.teamId` on every new product project, including per-team channel roots.
`Channel.teamId` and `Agent.teamId` mean that same real owning team. New PA,
global agent and external-agent homes use the actual team; no synthetic-system
Team owns new product content. Retire/rehome synthetic rows only from exact
verified lineage. Blueprint code/public schemas remain immutable global code.

Use direct indexed `organization_id` + `team_id` on **every T content table**,
including descendants, attachment/vault state, queue jobs, alerts and event
rows. Reuse existing team columns after their semantics are corrected; an
expand-phase alias must not become a second UOA structure. Direct scope makes
policies simple, reviewable and fast without recursive parent-policy queries.
The team column may remain nullable for quarantined legacy data; successful
new writes always require a valid non-null signed active-team match. NULL is
not a wildcard. Avoid rejecting an entire roll-out merely because quarantined
old mixed data cannot be safely assigned.

For every one of the 730 owning FK edges, assign exactly one of:

1. A content-to-content edge requires matching org + team, through a composite
   FK/unique tuple or a narrowly scoped immutable-ownership trigger where
   Prisma cannot express the relationship. Optional relationships still
   enforce equality whenever supplied; conflicting parents cannot be chosen
   opportunistically. Ownership never changes through an ordinary update.
2. A content-to-principal/auth edge references only a stable principal/session
   id, not duplicated identity data; subject-private checks remain additional.
3. A content-to-approved-policy/public descriptor edge uses explicit immutable
   kind and exact-org policy mapping. A descriptor cannot point back to private
   team content and then widen reach through its global classification.
4. A broker/control edge has a documented capability and projection. It grants
   no general cross-team content lookup. Retired cross-team sharing edges
   cannot authorize a current read.

Generate and review an edge manifest from Prisma relations **and live SQL
constraints**, including polymorphic UUID/string/JSON references not represented
as Prisma FKs: favorites, policies, budgets, scope/disclosure bases, artifact
resource ids, grant audiences, secret scopes, queue subjects, app connection
requests, dashboard grants/embeds, attachment ownership and cached evidence.
Cover every pair on joins such as TaskBoardPlacement, agent/channel binding,
Message root/reply, run/agent/thread, delegation parent/child/return thread,
knowledge space/page/parent/version/annotation/link/chunk, comms stream/contact/
endpoint/conversation, browser/run/thread, executor binding/session/command,
and workflow/step/task/env. The manifest is complete only when no unknown
relation remains. FK/unique checks bypass RLS and can reveal existence: scope
natural/idempotency keys by team and normalize resource errors, rather than
relying on RLS to fix cross-team foreign references.
[PostgreSQL referential checks](https://www.postgresql.org/docs/17/ddl-rowsecurity.html).

Natural keys currently joining teams need explicit migration, including
`Agent(organizationId,systemSlug)`, PA home keys, org channel-root uniqueness,
`ProductAccountLink(org,user,productSlug)`, connected-account/source identities,
`ModelSubscription(org,user,provider,account)`, `UserPresence(userId)`,
`UserPushSurfacePresence(userId,clientId)`, org-scoped settings and global
queue/event idempotency keys. Source-issued public account/page uniqueness can
remain global only behind a content-free broker; a failed constraint must not
reveal another team's account existence to a caller.

## Runtime and pool-safe RLS

Use two linked boundaries: admitted scope in the API/worker and PostgreSQL RLS.
Neither is a substitute for project/channel/private-disclosure authorization.
The scope is immutable `{organisation, realTeam, principal, admissionKind,
sessionOrJobBinding, expiry}` from current live UOA admission or a bounded
background job authorizer, not caller-supplied org/team filters. Auth/admin
roles cannot widen the content tuple. Team switches reject stale parent/id
payloads and any in-flight continuation carrying the old team.

The parent plan selects a short-lived signed scope assertion. The runtime signs
only admitted scope, with an externally provisioned key; PostgreSQL verifies
its HMAC with pgcrypto using a private migrator-provisioned key store. A
SECURITY DEFINER verification function owns only that key store, has fixed
`search_path`, explicitly qualified objects and revoked PUBLIC execute, and
returns verified scope or denial. App SQL cannot read the signing key, mint an
assertion, choose a bypass lane, or update the verifier/key table. Rotation
accepts bounded current/previous verifier keys; assertions have explicit
expiry and session/job binding. Secrets are not included in repository SQL,
logs, audit messages or command output. Missing, empty, malformed, expired,
wrong-signature or mismatched-binding assertions deny access and new writes.

This prevents arbitrary raw SQL from forging an org/team by `set_config`.
The trusted server process possessing the signing key remains inside the trust
boundary; it must validate admission before signing. Bare app-settable org/team
GUC strings alone protect against forgotten filters but **cannot** protect
against malicious SQL that sets the GUC to another team. A `system=true` or
`bypass=true` GUC is never implemented.

Enable **and FORCE** RLS on every content/capability table. Apply one restrictive
verified-team boundary with both `USING` and `WITH CHECK` to every applicable
runtime role. Existing finer per-principal/audience access remains enforced by
the shared authorization services (and by appropriate DB checks where possible).
Inherited O/M policy access uses separate role-bound typed projections, never
an OR arm on a content policy. No-context content query is rejected by the
facade and denied by PostgreSQL even if the facade is bypassed. Runtime has no
TRUNCATE/DDL/owner/BYPASSRLS/superuser/role-escalation privileges. Search, raw SQL,
relation includes, nested writes, aggregate/groupBy/count and bulk operations
all hit the same policies. Operations outside policy scope have explicit
operation-level brokers, not a general client flag.

**Do not hold a database transaction over a HTTP request, SSE/WebSocket lifetime
or agent run.** These paths contain minutes of provider/browser/storage IO;
Prisma's default interactive timeout is five seconds, and held connections
would starve both API and embedded worker. AsyncLocalStorage carries immutable
scope across async calls, while a scoped client facade creates a short
interactive transaction for each ordinary database operation. Within it:
`BEGIN → SET LOCAL assertion → execute on transaction client → COMMIT/ROLLBACK`.
Read operations may group related DB statements into a short explicit unit.
The assertion is set by parameter binding and logs never print it. Commit,
rollback or timeout resets transaction-local state; a broken pg connection is
destroyed, never returned with state/locks retained.
[PostgreSQL SET LOCAL](https://www.postgresql.org/docs/17/sql-set.html),
[Prisma transactions](https://www.prisma.io/docs/orm/prisma-client/queries/transactions).

The repo declares Prisma `^6.17.1` but the lockfile and installed runtime resolve
**6.19.3**. Its query-extension public callback is `model?/operation/args/query`
and does not provide a transaction handle. Calling captured `query(args)`
inside another transaction is not proof it uses that transaction connection.
Use a facade that dispatches onto the pinned transaction delegate/raw method;
prove this connection identity and RLS with actual PostgreSQL. Do not consume
private Prisma `_createPrismaPromise`, request-handler or transaction-id internals.
Relation includes execute as one scoped ORM query; DB policies enforce all
included tables. `Prisma.TransactionClient` excludes client lifecycle/transaction
methods, so existing transaction-taking service types need coherent updates.

Existing interactive `$transaction(callback, options)` gets one scoped pinned
transaction, with every service passed that client. The immutable scope is
checked whenever a nested service enters; same-scope nesting can reuse an
existing transaction deliberately, while changing the tuple fails before SQL.
Preserve isolation/timeout options, rollback behavior and explicit retry
semantics. No floating callback can keep using an expired transaction.

Convert the **nine production batch `$transaction([...])` sites** to explicit
callback transactions before introducing the facade; returning normal eager
Promises breaks Prisma batch laziness and atomicity. The sites are
`external-agent-activation.ts`, model-subscriptions `coordinator.ts`,
`voice-tools.ts`, team-admin `comms-connection-management.ts`, worker
`document-stream-lanes.ts` and PA `connectors.ts`, API `comms-connections.ts`,
`platform-announcements.ts`, and `executor-management-reads.ts`. Capture scopes
when constructing lazy/deferred operations; executing a previously captured
query after a team switch must not pick up another team's new scope.

All native pg product queries use the same short checked-out connection unit
with assertion set locally. Never run `SET LOCAL` on `pool.query` and the
content query on a second pooled connection. The advisory-lock connection in
`withSweepLock` only holds a lock; its body currently uses the caller's client,
so setting scope on the lock connection cannot authorize the body's statements.
It may keep a session-scoped *lock*, but no session-scoped tenant credentials.

## Worker, queue, realtime and external callbacks

`queue_jobs` is currently entirely unscoped JSON. `packages/db/src/queue.ts`
atomically inserts jobs using raw Prisma; `packages/runtime/src/queue.ts`
claims/renews/settles with an independent pg Pool. Many payloads hold only a
resource id. Add relational org/team ownership, subject kind/id and authenticated
scope/authorizer to every team job; derive it inside the current producer's
scoped transaction and verify target lineage there. Team A must not enqueue a
job referencing Team B even if its payload claims A or an organisation admin.
Consumer admission validates the persisted envelope and exact root before
loading content, then establishes ALS for the handler. Retries, dedupe,
continuations, cancellation, parent/child delegation, watchdogs, embed/extract,
mailbox dispatch, push, deep-product callbacks and long run checkpoints retain
that tuple. Existing fences/attempt checks remain intact. No whole-handler tx.

A poller cannot discover all teams by querying unrestricted content. Give a
separate restricted maintenance connection only EXECUTE on bounded claim/
renew/ack/reap functions, or an ID/team-only discovery interface. Discovery
returns a team tuple plus resource/job id/claim fence and due-time, not task
text, secret values, message content, transcripts, prompts, provider account
labels or queue JSON payloads. The ordinary scoped runtime loads a claimed
job's payload/content after verification. Use a sealed per-job capability if
maintenance must admit the subsequent team transaction; it must bind exact
team, subject/id and lease. Public global maintenance jobs are separate typed
control jobs and cannot reinterpret an arbitrary tenant payload as global.

Enumerate all sweeps in `worker-sweeps.ts`, `worker-sweeps-clients.ts`,
`worker-subscriptions-core.ts`, integrations/clients registrations and deep
product sweep modules. Scheduled triggers, reminders, pending messages,
delegations, workflows, dashboards/sources, contacts, mailbox sends/sync,
spreadsheets, browsers, executor status/sessions, local inference leases,
budget reservations, calls, push claims and vector reapers must either use
metadata-only discovery followed by team execution or an equally bounded
SQL maintenance primitive. Merely running them with a worker BYPASSRLS role
would defeat the requested guarantee. Backfill/seed/reconcile/rotation CLIs
use dedicated explicit administrative interfaces/roles and never export those
roles through `getPrismaClient()` into API or worker code.

Realtime currently publishes and persists websocket rows by org and performs
large-event ref resolution without team (`realtime-durable-publish.ts`,
`realtime.ts`, `realtime-publish.ts`). Make event rows, references, channels,
replay cursors/audiences and every in-memory subscriber exact-team. A shared
transport must carry metadata-only org/team/id envelopes; any payload read is
performed under the recipient's exact verified tuple before delivery.
`LISTEN/NOTIFY` itself is not protected by table RLS: sending plaintext content
on a shared notification channel would disclose it to another DB listener.
Auth revocation/public-policy invalidation can retain separate content-free
control lanes. Document live deltas/sheet ops/thinking/presence/push need the
same team check even when nothing is durably stored.

Webhook/OAuth/machine/push/provider callbacks have no interactive active team.
Use a non-content lookup by unguessable signed route/code/account/hash to find
one exact org/team principal/capability, verify it, then enter team execution.
Broker verification keys may be operationally global, but cannot hand the
caller an organisation-wide content client. FileService authorizes the
attachment row plus content parent before bytes, preview, thumbnail, export,
download URL or storage-accounting disclosure; object-storage keys and cached
results include exact team ownership. A pre-signed URL is a scoped temporary
capability and must not outlive the chosen revocation policy unnoticed.
## Roles, rollout, migration and recovery

| Connection/owner | Allowed reach |
|---|---|
| Schema owner / deploy migrator | DDL, immutable migrations, exact structural backfill/quarantine, role/verifier setup. Credential only in one-off deploy/maintenance jobs; never a serving container. |
| Scoped API/worker login | Non-owner, NOSUPERUSER, NOBYPASSRLS, no privileged-role membership. Exact-team content DML under signed local assertion, no unscoped fallback. |
| Auth/policy broker | Subject/session/verified UOA binding and allowlisted inherited policy operations only. No SELECT/DML on team content, no grant to become migrator. |
| Queue/sweep broker | Bounded opaque id/team/lease/due-time discovery and claim/settle functions only; no content/payload enumeration. |
| Scope verifier owner | Private HMAC key store and verification only; no team-content ownership or general SQL. PUBLIC privileges revoked. |
| Public catalogue/ops broker | Immutable public metadata and explicit safety/control projections only; no product history/user-secret enumeration. |

Provision roles/grants explicitly for local, isolated CI, multi-instance and
production. Do not assume changing `POSTGRES_USER` changes an existing volume's
role; inspect actual `rolsuper`, `rolbypassrls`, memberships, ownership and ACLs.
Revoke PUBLIC schema-create/default table/function grants, protect verifier
schemas, deny role escalation and apply safe default privileges for future
objects. RLS coverage gates also verify `FORCE`, policy expressions/role lists,
lookup function grants and the absence of runtime ownership. Existing serving
credentials must be rotated/revoked after the closed cut-over; retaining a
reachable unrestricted login is not delivery.

The transition is **deploy-incompatible**, even if individual ALTER statements
are additive. The current pipeline migrates before swapping old replicas;
old unscoped code cannot safely operate under new ownership or policies.
Register the new enforcement migration in the existing incompatible-migration
manifest and extend lint to detect RLS/role incompatibility, then drain **all**
old API/worker replicas before ownership enforcement/role cut-over. Do not
serve old and new scopes together during blue-green deployment.

Before that cut-over create a verified backup outside every checkout; inventory
all current objects, scope keys, row/byte counts, parent inconsistencies and
pending jobs. Run `scripts/inspect-team-shape.sql` and the expanded id-only
ownership report; the current inspector is insufficient on its own. Assign
only proven unique lineage, preserving ids/history once. Unresolved org-only,
synthetic-root or conflicting data gets a recorded NULL-team/quarantined state
that RLS cannot expose. Parent lineage, recipient/disclosure paths, existing
references and immutable evidence snapshots need consistent quarantine too;
an apparently well-owned child must not leak quarantined source data through
cached text or embeddings. Sensitive quarantined bytes/columns retain or gain
at-rest protection without becoming a second copy or disappearing.

All new migrations are immutable; do not modify the 300 historical table
creation/drop migrations. Expand schema, backfill/record quarantine, install
integrity/RLS, establish roles/verifier and validate the manifest in coherent
new migrations/admin operations. For every mapping record exact old id, final
org/team, authoritative evidence reason and version; no names/email/time/current
session guesses. An operator may later preview and atomically apply an exact
audited assignment, including descendants and derived caches, without lifting
RLS. Quarantine is an explicit loss of reach pending resolution, not reported
as successful recovery of that history. Rebuild derived vectors/caches only
from allowed same-team sources after assignment; never blindly reuse a mixed
org result.

Run upgrade-path fixtures from the committed baseline as well as a seeded
same-org/two-team mixed legacy fixture. Verify counts and attachment digests,
not only migration success. Large scope indexes must use the existing reviewed
CONCURRENTLY strategy and row policies must use verified-scope initplans or
another measured statement-local equivalent; HMAC per returned row is an
avoidable performance trap. Evaluate authority expiry against the current
database clock after every source lock; even a statement timestamp becomes
stale while waiting. Application transactions remain short.

Protected binaries start only after schema/role/verifier coverage passes. Each
startup fails closed on superuser/BYPASSRLS/content ownership, a missing table
policy, an unclassified granted object or missing verifier key. API health and
worker readiness include restricted-role probes; a green generic `/health`
alone does not prove isolation. Production exact-SHA promotion and authenticated
A/B surfaces are separate checks after merge/CI.

Rollback preserves closed data. Never restore an old unrestricted serving
binary/credential or disable RLS for health; if the new binary fails readiness,
keep serving stopped and diagnose or apply a reviewed corrective migration.
Backup restoration is an explicit operational recovery, not automatic error
handling. Shared local dev DB/bytes remain outside all worktrees and are never
reset by this task.

## Durable negative verification and completion gate

Use a dedicated freshly migrated database and **actual restricted runtime
credentials**, with a privileged fixture/migrator connection separate from the
code under test. Run package tests through Turbo with DATABASE_URL exported;
retain worker-before-API ordering or use the existing isolated two-DB runner.
No heavy build or suite was started for this audit.

Seed same organisation teams A/B plus unrelated organisation C; one person in
A only, one in B only, one in both, org owner/admin, team admin, a private-room
outsider and background service principals. Create sentinel content for every
classified ownership root and descendants, including private PA/system-agent
history, memory/vector source text, unattached uploads, connector/vault data,
notification/event payloads and personal account connections.

The combined implementation must demonstrate:

- Schema coverage: every mapped/live product table and partition/view/function
  is classified and protected; no additional model/object can land without a
  classification/policy test. All 730 relational edges plus polymorphic
  references have integrity disposition. Test current policy/ACL contents,
  not merely that a policy of that name exists.
- Missing/empty/malformed/expired/wrong-signature/wrong-purpose/wrong-version/
  wrong-key-id assertion denies rows and writes; `set_config` to B or a fake
  system/admin/bypass value cannot widen A. Wrong local/external org/team,
  inactive team, revoked session and stale worker principal fail admission.
- Runtime roles cannot bypass FORCE, own content tables, SET ROLE to owner,
  alter/drop policies, create SECURITY DEFINER functions, read verifier keys,
  TRUNCATE, mint arbitrary scope or invoke unrestricted maintenance. A direct
  connection and raw SQL are tested, not only HTTP wrappers.
- Unfiltered SELECT/count/aggregate/groupBy/joins/relation includes/raw search
  in A cannot return B; wrong-team id requests yield the same outcome as absent
  ids. INSERT/createMany/nested connect/upsert/update/bulk/delete cannot write
  B or construct an A row with B parent/source/agent/secret. Source/parent scope
  is immutable. Natural-key/FK errors and global match counts do not leak B.
- Real Prisma facade connection identity, one callback transaction, rollback,
  timeout, same-scope nested contract, refusal to change scope and migrated
  batch behavior pass on the locked client. Lazy query built under A cannot
  execute as B after a switch. Leaked/unawaited tx access is rejected.
- pg and Prisma pools of size one alternate A/B concurrently over many
  iterations; exceptions, cancellation, transaction retries, timers, delayed
  callbacks and failed rollback cannot contaminate the next borrower. Native
  query content runs on the connection whose assertion was set.
- A producer cannot queue a B resource under A. Worker handlers/sweep discovery,
  retries, continuation/resume, delegation, mailbox dispatch, alerts/push,
  deep-product webhooks and vector jobs preserve exact team. Forged/mismatched
  queue envelope is rejected before payload content lookup. Broker outputs are
  tested content-free and grants expose no alternative broad client.
- Shared realtime NOTIFY envelopes expose no plaintext cross-team content;
  replay/ref resolution, Last-Event-ID, ephemeral document/thinking/presence
  and late fanout cannot deliver B while A is active. Existing replay ordering,
  idempotency and queue claim fencing still work at two instances.
- Backfill deterministically assigns only unique known lineage; mixed-parent,
  synthetic-org and orphan fixtures are quarantined without dropped/copied
  history. Quarantine + cached/source/evidence descendants are unreadable.
  Upgrade and restore metadata counts/digests match, new writes cannot produce
  ownerless rows and audited unquarantine cannot cross-link teams.
- API and headless browser tests verify **the same human and org admin** get
  only A, switch through verified UOA admission and get only B, then return to
  A without reused drafts/cache/streams. Include every content endpoint and
  private account/resource surface, not only the sidebar screenshot.

Required verification is the complete classified boundary, not a representative
three-table policy test. Finish with schema/role checks, focused and appropriate
full suites, upgrade/mock-LLM/multi-instance smoke, local rendered flows, all
required CI jobs, exact production deployment and authenticated same-org A/B
proof reported distinctly. Keep docs/brief and routed standards synchronized.

## Identity authority gap that must be explicit

Current `User` persists email, displayName, passwordHash and avatarUrl; comments
call profile a non-authoritative mirror and defer deletion. Local org/team
membership projections also survive. This is an existing violation of the
user's UOA authority rule for a bound deployment, not justification to use those
rows as membership authority for RLS. The new boundary must use live UOA
admission and stable subject/org/team references, reject bound local-password
fallbacks and add no new duplicate identity/profile/hierarchy store. The combined
plan must retain an explicit API-backed identity/profile/projection removal
migration rather than silently treating these mirrors as settled authority.
For a no-IdP local install, existing explicit local identity/membership may remain.

## Audit limits

This is source and standards review at the pinned commit plus official
PostgreSQL/Prisma contract verification. It did not connect to production or
inspect its current role attributes/row lineage, and it did not execute a
migration, package test, browser flow, scope-signing prototype or pool stress
suite. Those are implementation and rollout gates, not claimed audit results.
The ownership table is exhaustive by schema model count; M/Q typed subcases and
all live-object/polymorphic-edge coverage must be frozen in the reviewed combined
plan and then mechanically enforced. No implementation begins until Astra and
Kimix have reviewed the complete plan.
