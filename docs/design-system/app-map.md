# App surface map

Source inventory at the catalog baseline. Counts below are declarations and files, **not independent screens**. Relative channel paths are children of `/channels`; route aliases and query-selected tabs reuse owning screens. This map establishes inspection coverage, not visual verification.

## Route declarations

### admin/src/router.tsx

165 literal route declarations. Public web additionally mounts `/` and `*` in `web/src/routes.tsx`.

| Route declaration | Owner | Source line |
| --- | --- | --- |
| `/` | `RootRouteRedirect` | [177](../../admin/src/router.tsx#L177) |
| `/bootstrap` | `BootstrapPage` | [181](../../admin/src/router.tsx#L181) |
| `/login` | `LoginRoute` | [185](../../admin/src/router.tsx#L185) |
| `/login/completing` | `ExternalAuthCompletionPage` | [189](../../admin/src/router.tsx#L189) |
| `/site-agent/embed/:publicId` | `SiteAgentEmbedPage` | [192](../../admin/src/router.tsx#L192) |
| `/site-agent/sign-in/:publicId` | `SiteAgentSignInPage` | [193](../../admin/src/router.tsx#L193) |
| `/knowledge-base/pages/:pageId` | `KnowledgePageRedirect` | [195](../../admin/src/router.tsx#L195) |
| `/documents/:spaceId/:pageId` | `DocumentWindowPage` | [201](../../admin/src/router.tsx#L201) |
| `/newsletter/unsubscribe/:token` | `NewsletterUnsubscribePage` | [207](../../admin/src/router.tsx#L207) |
| `/newsletter/subscribe/:formId` | `NewsletterSubscribePage` | [213](../../admin/src/router.tsx#L213) |
| `/newsletter/subscribe/:formId/:outcome` | `NewsletterSubscribePage` | [217](../../admin/src/router.tsx#L217) |
| `/contact/:formId` | `ContactFormPublicPage` | [221](../../admin/src/router.tsx#L221) |
| `/contact/:formId/:outcome` | `ContactFormPublicPage` | [225](../../admin/src/router.tsx#L225) |
| `/threads` | `ThreadsPage` | [231](../../admin/src/router.tsx#L231) |
| `/unread-messages` | `UnreadMessagesPage` | [232](../../admin/src/router.tsx#L232) |
| `/channels` | `ChannelsPage` | [236](../../admin/src/router.tsx#L236) |
| `new` | `ChannelConversationComposePage` | [241](../../admin/src/router.tsx#L241) |
| `:channelId/threads/:threadId/replies/:rootMessageId` | `Parent-owned pane or registry entry` | [246](../../admin/src/router.tsx#L246) |
| `:channelId/threads/:threadId/dashboards/:dashboardId` | `Parent-owned pane or registry entry` | [250](../../admin/src/router.tsx#L250) |
| `:channelId/threads/:threadId` | `Parent-owned pane or registry entry` | [257](../../admin/src/router.tsx#L257) |
| `:channelId/tools/:toolId` | `Parent-owned pane or registry entry` | [264](../../admin/src/router.tsx#L264) |
| `:channelId/threads/:threadId/info` | `Parent-owned pane or registry entry` | [270](../../admin/src/router.tsx#L270) |
| `:channelId/threads/:threadId/info/members` | `Parent-owned pane or registry entry` | [271](../../admin/src/router.tsx#L271) |
| `:channelId/threads/:threadId/info/members/add` | `Parent-owned pane or registry entry` | [272](../../admin/src/router.tsx#L272) |
| `:channelId/info` | `Parent-owned pane or registry entry` | [273](../../admin/src/router.tsx#L273) |
| `:channelId/info/members` | `Parent-owned pane or registry entry` | [274](../../admin/src/router.tsx#L274) |
| `:channelId/info/members/add` | `Parent-owned pane or registry entry` | [275](../../admin/src/router.tsx#L275) |
| `:channelId` | `Parent-owned pane or registry entry` | [276](../../admin/src/router.tsx#L276) |
| `/projects` | `ProjectsIndexPage` | [280](../../admin/src/router.tsx#L280) |
| `/projects/directory` | `ProjectDirectoryPage` | [284](../../admin/src/router.tsx#L284) |
| `/projects/:projectId` | `ProjectView` | [288](../../admin/src/router.tsx#L288) |
| `/projects/:projectId/board` | `ProjectView` | [292](../../admin/src/router.tsx#L292) |
| `/projects/:projectId/boards/:boardId/settings` | `BoardSettingsPage` | [296](../../admin/src/router.tsx#L296) |
| `/projects/:projectId/backlog` | `ProjectView` | [300](../../admin/src/router.tsx#L300) |
| `/projects/:projectId/insights` | `ProjectView` | [304](../../admin/src/router.tsx#L304) |
| `/projects/:projectId/docs` | `ProjectView` | [308](../../admin/src/router.tsx#L308) |
| `/projects/:projectId/settings` | `ProjectView` | [312](../../admin/src/router.tsx#L312) |
| `/projects/:projectId/dashboards` | `ProjectView` | [316](../../admin/src/router.tsx#L316) |
| `/projects/:projectId/dashboards/:dashboardId` | `ProjectDashboardPage` | [323](../../admin/src/router.tsx#L323) |
| `/projects/:projectId/dashboards/:dashboardId/designer` | `ProjectDashboardPage` | [327](../../admin/src/router.tsx#L327) |
| `/projects/:projectId/dashboards/:dashboardId/designer/replies/:rootMessageId` | `ProjectDashboardPage` | [331](../../admin/src/router.tsx#L331) |
| `/projects/:projectId/dashboards/:dashboardId/designer/tools/:toolId` | `ProjectDashboardPage` | [335](../../admin/src/router.tsx#L335) |
| `/knowledge-base` | `KnowledgeBasePage` | [338](../../admin/src/router.tsx#L338) |
| `/knowledge-base/latest` | `KnowledgeBasePage` | [339](../../admin/src/router.tsx#L339) |
| `/knowledge-base/shared-with-me` | `KnowledgeBasePage` | [340](../../admin/src/router.tsx#L340) |
| `/knowledge-base/agents` | `KnowledgeBasePage` | [341](../../admin/src/router.tsx#L341) |
| `/knowledge-base/agents/:agentId` | `KnowledgeBasePage` | [342](../../admin/src/router.tsx#L342) |
| `/knowledge-base/spaces/:spaceId` | `KnowledgeBasePage` | [343](../../admin/src/router.tsx#L343) |
| `/knowledge-base/spaces/:spaceId/items/*` | `KnowledgeBasePage` | [344](../../admin/src/router.tsx#L344) |
| `/knowledge-base/agents/:agentId/items/*` | `KnowledgeBasePage` | [345](../../admin/src/router.tsx#L345) |
| `/projects/:projectId/docs/spaces/:spaceId` | `ProjectView` | [346](../../admin/src/router.tsx#L346) |
| `/projects/:projectId/docs/spaces/:spaceId/items/*` | `ProjectView` | [347](../../admin/src/router.tsx#L347) |
| `/knowledge-base/views/:productView` | `KnowledgeBasePage` | [348](../../admin/src/router.tsx#L348) |
| `/comms` | `ContextualListRoute` | [350](../../admin/src/router.tsx#L350) |
| `/mail` | `ConnectedMailPage` | [352](../../admin/src/router.tsx#L352) |
| `/mail/:source/:accountId` | `ConnectedMailPage` | [353](../../admin/src/router.tsx#L353) |
| `/mail/:source/:accountId/threads/:threadId` | `ConnectedMailPage` | [355](../../admin/src/router.tsx#L355) |
| `/mail/:source/:accountId/compose` | `ConnectedMailPage` | [358](../../admin/src/router.tsx#L358) |
| `/admin` | `ContextualListRoute` | [361](../../admin/src/router.tsx#L361) |
| `/admin/agents` | `AgentsPage` | [363](../../admin/src/router.tsx#L363) |
| `/admin/site-agents` | `SiteAgentsPage` | [364](../../admin/src/router.tsx#L364) |
| `/admin/site-agents/new` | `NewSiteAgentPage` | [365](../../admin/src/router.tsx#L365) |
| `/admin/site-agents/:installationId` | `SiteAgentDetailPage` | [366](../../admin/src/router.tsx#L366) |
| `/admin/agents/new` | `NewAgentPage` | [367](../../admin/src/router.tsx#L367) |
| `/admin/agents/:agentId/todos/:todoId` | `AgentTodoDetailPage` | [368](../../admin/src/router.tsx#L368) |
| `/admin/agents/:agentId/todo-templates/:templateId` | `AgentTodoDetailPage` | [369](../../admin/src/router.tsx#L369) |
| `/admin/agents/:agentId/publish` | `AgentPublishPage` | [370](../../admin/src/router.tsx#L370) |
| `/admin/agents/:agentId` | `AgentDetailPage` | [371](../../admin/src/router.tsx#L371) |
| `/admin/agents/:agentId/communications` | `AgentCommunicationHistoryPage` | [372](../../admin/src/router.tsx#L372) |
| `/admin/agents/:agentId/communications/:communicationId` | `AgentCommunicationPage` | [373](../../admin/src/router.tsx#L373) |
| `/admin/agents/:agentId/mailbox` | `AgentMailboxPage` | [374](../../admin/src/router.tsx#L374) |
| `/admin/agent-store` | `AgentStorePage` | [375](../../admin/src/router.tsx#L375) |
| `/admin/agent-store/:slug` | `AgentListingPage` | [376](../../admin/src/router.tsx#L376) |
| `/admin/apps` | `AppsPage` | [377](../../admin/src/router.tsx#L377) |
| `/admin/apps/:slug` | `AppDetailPage` | [378](../../admin/src/router.tsx#L378) |
| `/admin/apps/integrations/:slug` | `IntegrationPage` | [379](../../admin/src/router.tsx#L379) |
| `/admin/computers` | `ComputersPage` | [380](../../admin/src/router.tsx#L380) |
| `/admin/computers/sessions` | `ExecutorSessionsPage` | [381](../../admin/src/router.tsx#L381) |
| `/admin/computers/:executorId` | `ComputerDetailPage` | [382](../../admin/src/router.tsx#L382) |
| `/admin/computers/:executorId/sessions/:sessionId` | `ExecutorSessionPage` | [384](../../admin/src/router.tsx#L384) |
| `/admin/automations` | `AutomationsPage` | [387](../../admin/src/router.tsx#L387) |
| `/admin/automations/triggers/:triggerId` | `TriggerDetailPage` | [389](../../admin/src/router.tsx#L389) |
| `/admin/automations/batch-jobs/new` | `TaskSetCreatePage` | [393](../../admin/src/router.tsx#L393) |
| `/admin/automations/batch-jobs/:taskSetId` | `TaskSetDetailPage` | [397](../../admin/src/router.tsx#L397) |
| `/admin/automations/workflows/designer` | `WorkflowDesignerPage` | [401](../../admin/src/router.tsx#L401) |
| `/admin/automations/workflows/designer/:workflowTemplateId` | `WorkflowDesignerPage` | [405](../../admin/src/router.tsx#L405) |
| `/admin/overview` | `OverviewPage` | [409](../../admin/src/router.tsx#L409) |
| `/admin/people` | `PeoplePage` | [410](../../admin/src/router.tsx#L410) |
| `/admin/teams` | `TeamsPage` | [411](../../admin/src/router.tsx#L411) |
| `/admin/teams/:teamId` | `TeamPage` | [412](../../admin/src/router.tsx#L412) |
| `/admin/phone-numbers` | `SmsNumbersPage` | [413](../../admin/src/router.tsx#L413) |
| `/admin/phone-numbers/new` | `SmsAddNumberPage` | [414](../../admin/src/router.tsx#L414) |
| `/admin/phone-numbers/applications/:applicationId` | `SmsApplicationPage` | [415](../../admin/src/router.tsx#L415) |
| `/admin/phone-numbers/:numberId` | `SmsNumberPage` | [416](../../admin/src/router.tsx#L416) |
| `/admin/teams/:teamId/phone-numbers/:numberId` | `SmsTeamNumberPage` | [417](../../admin/src/router.tsx#L417) |
| `/admin/email-addresses` | `EmailAddressesPage` | [418](../../admin/src/router.tsx#L418) |
| `/admin/email-addresses/new` | `AddEmailAddressPage` | [419](../../admin/src/router.tsx#L419) |
| `/admin/email-addresses/:accountId` | `EmailAddressAccountPage` | [420](../../admin/src/router.tsx#L420) |
| `/admin/organisation` | `OrganizationPage` | [421](../../admin/src/router.tsx#L421) |
| `/admin/models` | `ModelsPage` | [422](../../admin/src/router.tsx#L422) |
| `/admin/models/choices` | `ModelChoicesPage` | [423](../../admin/src/router.tsx#L423) |
| `/admin/models/profiles` | `ModelProfilesPage` | [424](../../admin/src/router.tsx#L424) |
| `/admin/connections` | `CompanyConnectionsPage` | [425](../../admin/src/router.tsx#L425) |
| `/admin/connections/:accountId` | `CompanyAccountPage` | [426](../../admin/src/router.tsx#L426) |
| `/admin/keys` | `KeysPage` | [427](../../admin/src/router.tsx#L427) |
| `/admin/usage` | `UsagePage` | [428](../../admin/src/router.tsx#L428) |
| `/admin/billing` | `BillingPage` | [429](../../admin/src/router.tsx#L429) |
| `/admin/billing/cycles` | `BillingCyclesPage` | [430](../../admin/src/router.tsx#L430) |
| `/admin/billing/invoices` | `BillingInvoicesPage` | [431](../../admin/src/router.tsx#L431) |
| `/admin/security` | `OrganizationSecurityPage` | [432](../../admin/src/router.tsx#L432) |
| `/admin/security/audit/:entryId` | `AuditEntryPage` | [433](../../admin/src/router.tsx#L433) |
| `/admin/security/programs/:credentialId` | `OrganizationPairedAgentDetailPage` | [435](../../admin/src/router.tsx#L435) |
| `/admin/advanced/tools` | `ToolsPage` | [439](../../admin/src/router.tsx#L439) |
| `/admin/advanced/tools/:toolId` | `ToolDetailPage` | [440](../../admin/src/router.tsx#L440) |
| `/admin/advanced/access-rules` | `PolicyPage` | [441](../../admin/src/router.tsx#L441) |
| `/admin/advanced/announcements` | `AnnouncementsPage` | [442](../../admin/src/router.tsx#L442) |
| `/admin/advanced/pricing` | `ModelPricingPage` | [443](../../admin/src/router.tsx#L443) |
| `/admin/advanced/model-levels` | `ModelLevelsPage` | [444](../../admin/src/router.tsx#L444) |
| `/admin/advanced/telemetry` | `TelemetryPage` | [445](../../admin/src/router.tsx#L445) |
| `/admin/advanced/skills` | `PlatformSkillsPage` | [446](../../admin/src/router.tsx#L446) |
| `/admin/advanced/skills/:skillId` | `PlatformSkillsPage` | [447](../../admin/src/router.tsx#L447) |
| `/admin/advanced/skills/:skillId/pages/:pageId` | `PlatformSkillsPage` | [448](../../admin/src/router.tsx#L448) |
| `/admin/advanced/health` | `OpsHealthPage` | [449](../../admin/src/router.tsx#L449) |
| `/admin/advanced/tool-feedback` | `ToolFeedbackPage` | [450](../../admin/src/router.tsx#L450) |
| `/admin/advanced/tool-feedback/:reportId` | `ToolFeedbackPage` | [451](../../admin/src/router.tsx#L451) |
| `/admin/advanced/agent-store-review` | `AgentStoreReviewPage` | [452](../../admin/src/router.tsx#L452) |
| `/admin/advanced/agent-store-review/:versionId` | `AgentStoreSubmissionPage` | [454](../../admin/src/router.tsx#L454) |
| `/admin/advanced/push` | `PushCredentialsPage` | [457](../../admin/src/router.tsx#L457) |
| `/admin/advanced/debug` | `SessionDebugPage` | [458](../../admin/src/router.tsx#L458) |
| `/admin/personal/profile` | `SettingsProfilePage` | [461](../../admin/src/router.tsx#L461) |
| `/admin/personal/notifications` | `NotificationsPage` | [462](../../admin/src/router.tsx#L462) |
| `/admin/personal/appearance` | `AppearancePage` | [463](../../admin/src/router.tsx#L463) |
| `/admin/personal/status` | `StatusesPage` | [464](../../admin/src/router.tsx#L464) |
| `/admin/personal/status/:statusId` | `StatusDetailPage` | [465](../../admin/src/router.tsx#L465) |
| `/admin/personal/google` | `GooglePage` | [466](../../admin/src/router.tsx#L466) |
| `/admin/personal/google/:accountId` | `GoogleAccountPage` | [467](../../admin/src/router.tsx#L467) |
| `/admin/personal/hubspot` | `HubSpotSyncPage` | [468](../../admin/src/router.tsx#L468) |
| `/admin/personal/accounts` | `ConnectionsPage` | [469](../../admin/src/router.tsx#L469) |
| `/admin/personal/accounts/:accountId` | `PersonalAccountPage` | [470](../../admin/src/router.tsx#L470) |
| `/admin/personal/computers` | `YourComputersPage` | [471](../../admin/src/router.tsx#L471) |
| `/admin/personal/keys` | `SecretsPage` | [472](../../admin/src/router.tsx#L472) |
| `/admin/personal/usage` | `PersonalUsagePage` | [473](../../admin/src/router.tsx#L473) |
| `/admin/personal/security` | `SecurityPage` | [474](../../admin/src/router.tsx#L474) |
| `/admin/personal/security/programs/:credentialId` | `PairedAgentDetailPage` | [476](../../admin/src/router.tsx#L476) |
| `/settings` | `ContextualListRoute` | [480](../../admin/src/router.tsx#L480) |
| `/settings/profile` | `SettingsProfilePage` | [481](../../admin/src/router.tsx#L481) |
| `/settings/notifications` | `NotificationsPage` | [482](../../admin/src/router.tsx#L482) |
| `/settings/appearance` | `AppearancePage` | [483](../../admin/src/router.tsx#L483) |
| `/settings/status` | `StatusesPage` | [484](../../admin/src/router.tsx#L484) |
| `/settings/status/:statusId` | `StatusDetailPage` | [485](../../admin/src/router.tsx#L485) |
| `/settings/google` | `GooglePage` | [486](../../admin/src/router.tsx#L486) |
| `/settings/google/:accountId` | `GoogleAccountPage` | [487](../../admin/src/router.tsx#L487) |
| `/settings/hubspot` | `HubSpotSyncPage` | [488](../../admin/src/router.tsx#L488) |
| `/settings/accounts` | `ConnectionsPage` | [489](../../admin/src/router.tsx#L489) |
| `/settings/accounts/:accountId` | `PersonalAccountPage` | [490](../../admin/src/router.tsx#L490) |
| `/settings/computers` | `YourComputersPage` | [491](../../admin/src/router.tsx#L491) |
| `/settings/keys` | `SecretsPage` | [492](../../admin/src/router.tsx#L492) |
| `/settings/usage` | `PersonalUsagePage` | [493](../../admin/src/router.tsx#L493) |
| `/settings/security` | `SecurityPage` | [494](../../admin/src/router.tsx#L494) |
| `/settings/security/programs/:credentialId` | `PairedAgentDetailPage` | [496](../../admin/src/router.tsx#L496) |
| `/alerts` | `AlertsPage` | [501](../../admin/src/router.tsx#L501) |
| `/news` | `NewsPage` | [504](../../admin/src/router.tsx#L504) |
| `/search` | `SearchPage` | [506](../../admin/src/router.tsx#L506) |
| `/feedback` | `FeedbackPage` | [510](../../admin/src/router.tsx#L510) |
| `*` | `NotFoundPage` | [516](../../admin/src/router.tsx#L516) |

### admin/src/router-clients-routes.tsx

30 literal route declarations. Public web additionally mounts `/` and `*` in `web/src/routes.tsx`.

| Route declaration | Owner | Source line |
| --- | --- | --- |
| `/comms/dashboard` | `CommsDashboardPage` | [35](../../admin/src/router-clients-routes.tsx#L35) |
| `/comms/inbox` | `CommsPage` | [37](../../admin/src/router-clients-routes.tsx#L37) |
| `/comms/conversations/:id` | `CommsPage` | [38](../../admin/src/router-clients-routes.tsx#L38) |
| `/comms/conversations/:id/client` | `CommsPage` | [39](../../admin/src/router-clients-routes.tsx#L39) |
| `/comms/accounts` | `CommsAccountsPage` | [40](../../admin/src/router-clients-routes.tsx#L40) |
| `/comms/accounts/connect` | `CommsConnectMetaPage` | [41](../../admin/src/router-clients-routes.tsx#L41) |
| `/comms/accounts/:id/activity/threads/:threadId/replies/:rootMessageId` | `CommsActivityPage` | [42](../../admin/src/router-clients-routes.tsx#L42) |
| `/comms/accounts/:id/activity/threads/:threadId` | `CommsActivityPage` | [44](../../admin/src/router-clients-routes.tsx#L44) |
| `/comms/accounts/:id/activity` | `CommsActivityPage` | [45](../../admin/src/router-clients-routes.tsx#L45) |
| `/comms/accounts/:id` | `CommsAccountsPage` | [46](../../admin/src/router-clients-routes.tsx#L46) |
| `/comms/customers` | `CommsContactsPage` | [47](../../admin/src/router-clients-routes.tsx#L47) |
| `/comms/customers/:contactId` | `CommsContactDetailPage` | [48](../../admin/src/router-clients-routes.tsx#L48) |
| `/comms/customers/:provider/:teamId/:recordId` | `CommsCustomerDetailPage` | [49](../../admin/src/router-clients-routes.tsx#L49) |
| `/comms/locations` | `CommsLocationsPage` | [50](../../admin/src/router-clients-routes.tsx#L50) |
| `/comms/objects/:provider/:teamId` | `CommsObjectsPage` | [51](../../admin/src/router-clients-routes.tsx#L51) |
| `/comms/objects/:provider/:teamId/:objectId` | `CommsObjectsPage` | [52](../../admin/src/router-clients-routes.tsx#L52) |
| `/comms/records/:provider/:teamId/:objectId/:recordId` | `CommsRecordDetailPage` | [53](../../admin/src/router-clients-routes.tsx#L53) |
| `/comms/profile-model/:provider/:teamId` | `CommsProfileModelPage` | [54](../../admin/src/router-clients-routes.tsx#L54) |
| `/comms/businesses` | `CommsBusinessesPage` | [55](../../admin/src/router-clients-routes.tsx#L55) |
| `/comms/businesses/:provider/:teamId/:recordId` | `CommsBusinessDetailPage` | [56](../../admin/src/router-clients-routes.tsx#L56) |
| `/comms/fields/:kind` | `CommsCrmFieldsPage` | [57](../../admin/src/router-clients-routes.tsx#L57) |
| `/comms/crm-settings` | `CommsCrmSettingsPage` | [58](../../admin/src/router-clients-routes.tsx#L58) |
| `/comms/saved-replies` | `CommsSavedRepliesPage` | [59](../../admin/src/router-clients-routes.tsx#L59) |
| `/comms/translation-settings` | `CommsTranslationSettingsPage` | [60](../../admin/src/router-clients-routes.tsx#L60) |
| `/comms/newsletter` | `CommsNewsletterPage` | [61](../../admin/src/router-clients-routes.tsx#L61) |
| `/comms/newsletter/campaigns/:campaignId` | `CommsNewsletterCampaignPage` | [62](../../admin/src/router-clients-routes.tsx#L62) |
| `/comms/newsletter/campaigns/:campaignId/content` | `CommsNewsletterContentPage` | [63](../../admin/src/router-clients-routes.tsx#L63) |
| `/comms/newsletter/forms/:formId` | `CommsNewsletterFormPage` | [64](../../admin/src/router-clients-routes.tsx#L64) |
| `/comms/contact-forms` | `CommsContactFormsPage` | [65](../../admin/src/router-clients-routes.tsx#L65) |
| `/comms/contact-forms/:formId` | `CommsContactFormPage` | [66](../../admin/src/router-clients-routes.tsx#L66) |

### web/src/pages/registry.ts

11 literal route declarations. Public web additionally mounts `/` and `*` in `web/src/routes.tsx`.

| Route declaration | Owner | Source line |
| --- | --- | --- |
| `/site-agents` | `Parent-owned pane or registry entry` | [49](../../web/src/pages/registry.ts#L49) |
| `/docs/installation` | `Parent-owned pane or registry entry` | [57](../../web/src/pages/registry.ts#L57) |
| `/docs/api` | `Parent-owned pane or registry entry` | [65](../../web/src/pages/registry.ts#L65) |
| `/docs/connect` | `Parent-owned pane or registry entry` | [73](../../web/src/pages/registry.ts#L73) |
| `/docs/mcp` | `Parent-owned pane or registry entry` | [81](../../web/src/pages/registry.ts#L81) |
| `/docs/executors` | `Parent-owned pane or registry entry` | [89](../../web/src/pages/registry.ts#L89) |
| `/docs/executor-setup` | `Parent-owned pane or registry entry` | [97](../../web/src/pages/registry.ts#L97) |
| `/eu` | `Parent-owned pane or registry entry` | [105](../../web/src/pages/registry.ts#L105) |
| `/contact` | `Parent-owned pane or registry entry` | [113](../../web/src/pages/registry.ts#L113) |
| `/terms` | `Parent-owned pane or registry entry` | [121](../../web/src/pages/registry.ts#L121) |
| `/privacy` | `Parent-owned pane or registry entry` | [129](../../web/src/pages/registry.ts#L129) |

## Full rendered-source coverage

Every TSX source under the UI roots is listed below by directory. Hooks and fixture files can also use TSX; this is a completeness index, not a screen count. Native Swift/Rust surfaces are separate renderer implementations; see the catalog boundary section.

### admin/src: 1382 TSX files

**admin/src/bridges**

[AttentionDisplayManager](../../admin/src/bridges/AttentionDisplayManager.tsx), [DirectDesktopUpdatePrompt](../../admin/src/bridges/DirectDesktopUpdatePrompt.tsx), [DirectoryRealtimeBridge](../../admin/src/bridges/DirectoryRealtimeBridge.tsx), [ExternalAuthRouterBridge](../../admin/src/bridges/ExternalAuthRouterBridge.tsx), [MessageNotificationBridge](../../admin/src/bridges/MessageNotificationBridge.tsx), [NativeChromeThemeBridge](../../admin/src/bridges/NativeChromeThemeBridge.tsx), [NativeShellBridge](../../admin/src/bridges/NativeShellBridge.tsx), [PushSurfacePresenceHeartbeat](../../admin/src/bridges/PushSurfacePresenceHeartbeat.tsx)

**admin/src/components/features/accounts**

[AccountStatusPill](../../admin/src/components/features/accounts/AccountStatusPill.tsx), [AccountUsedIn](../../admin/src/components/features/accounts/AccountUsedIn.tsx), [AccountsList](../../admin/src/components/features/accounts/AccountsList.tsx), [AllowAgents](../../admin/src/components/features/accounts/AllowAgents.tsx), [CheckAccess](../../admin/src/components/features/accounts/CheckAccess.tsx), [CheckAccessDialog](../../admin/src/components/features/accounts/CheckAccessDialog.tsx), [MailActionChoice](../../admin/src/components/features/accounts/MailActionChoice.tsx), [MailAutomationSettings](../../admin/src/components/features/accounts/MailAutomationSettings.tsx), [MailSyncSettings](../../admin/src/components/features/accounts/MailSyncSettings.tsx)

**admin/src/components/features/agent-store**

[AgentListingCard](../../admin/src/components/features/agent-store/AgentListingCard.tsx), [AgentListingHero](../../admin/src/components/features/agent-store/AgentListingHero.tsx), [AgentStoreBuiltIn](../../admin/src/components/features/agent-store/AgentStoreBuiltIn.tsx), [AgentStoreCatalogue](../../admin/src/components/features/agent-store/AgentStoreCatalogue.tsx), [AgentStoreMine](../../admin/src/components/features/agent-store/AgentStoreMine.tsx), [AgentStoreSection](../../admin/src/components/features/agent-store/AgentStoreSection.tsx), [AgentStoreShelf](../../admin/src/components/features/agent-store/AgentStoreShelf.tsx), [AgentStoreToolbar](../../admin/src/components/features/agent-store/AgentStoreToolbar.tsx), [InstallListingDialog](../../admin/src/components/features/agent-store/InstallListingDialog.tsx), [ListingAboutTab](../../admin/src/components/features/agent-store/ListingAboutTab.tsx), [ListingAvatar](../../admin/src/components/features/agent-store/ListingAvatar.tsx), [ListingChecksTab](../../admin/src/components/features/agent-store/ListingChecksTab.tsx), [ListingInsideTab](../../admin/src/components/features/agent-store/ListingInsideTab.tsx), [ListingItemList](../../admin/src/components/features/agent-store/ListingItemList.tsx), [ListingItemReader](../../admin/src/components/features/agent-store/ListingItemReader.tsx), [ListingManageTab](../../admin/src/components/features/agent-store/ListingManageTab.tsx), [ListingTrustMark](../../admin/src/components/features/agent-store/ListingTrustMark.tsx), [ListingVersionsTab](../../admin/src/components/features/agent-store/ListingVersionsTab.tsx), [PublishAgentPicker](../../admin/src/components/features/agent-store/PublishAgentPicker.tsx)

**admin/src/components/features/agent-store/publish**

[PublishChooseStep](../../admin/src/components/features/agent-store/publish/PublishChooseStep.tsx), [PublishDiff](../../admin/src/components/features/agent-store/publish/PublishDiff.tsx), [PublishFindingRow](../../admin/src/components/features/agent-store/publish/PublishFindingRow.tsx), [PublishItemPanel](../../admin/src/components/features/agent-store/publish/PublishItemPanel.tsx), [PublishItemRows](../../admin/src/components/features/agent-store/publish/PublishItemRows.tsx), [PublishListingFields](../../admin/src/components/features/agent-store/publish/PublishListingFields.tsx), [PublishReviewStep](../../admin/src/components/features/agent-store/publish/PublishReviewStep.tsx), [PublishStrip](../../admin/src/components/features/agent-store/publish/PublishStrip.tsx), [PublishTravelGroup](../../admin/src/components/features/agent-store/publish/PublishTravelGroup.tsx), [PublishWaiting](../../admin/src/components/features/agent-store/publish/PublishWaiting.tsx)

**admin/src/components/features/agent-store/review**

[ReviewDecisionBar](../../admin/src/components/features/agent-store/review/ReviewDecisionBar.tsx), [ReviewQueue](../../admin/src/components/features/agent-store/review/ReviewQueue.tsx)

**admin/src/components/features/agents**

[AgentAvailability](../../admin/src/components/features/agents/AgentAvailability.tsx), [AgentAvailableTools](../../admin/src/components/features/agents/AgentAvailableTools.tsx), [AgentAvatarDraftPanel](../../admin/src/components/features/agents/AgentAvatarDraftPanel.tsx), [AgentAvatarGenerationIndicator](../../admin/src/components/features/agents/AgentAvatarGenerationIndicator.tsx), [AgentAvatarQuickEdit](../../admin/src/components/features/agents/AgentAvatarQuickEdit.tsx), [AgentDetailDrawer](../../admin/src/components/features/agents/AgentDetailDrawer.tsx), [AgentDocumentsTab](../../admin/src/components/features/agents/AgentDocumentsTab.tsx), [AgentEmailSection](../../admin/src/components/features/agents/AgentEmailSection.tsx), [AgentIdentityBlock](../../admin/src/components/features/agents/AgentIdentityBlock.tsx), [AgentKnowledgeTabs](../../admin/src/components/features/agents/AgentKnowledgeTabs.tsx), [AgentLearningPane](../../admin/src/components/features/agents/AgentLearningPane.tsx), [AgentMemoryDetail](../../admin/src/components/features/agents/AgentMemoryDetail.tsx), [AgentMessagePreview](../../admin/src/components/features/agents/AgentMessagePreview.tsx), [AgentOwnerCell](../../admin/src/components/features/agents/AgentOwnerCell.tsx), [AgentOwnershipState](../../admin/src/components/features/agents/AgentOwnershipState.tsx), [AgentRunFailuresPanel](../../admin/src/components/features/agents/AgentRunFailuresPanel.tsx), [AgentTriggerPanel](../../admin/src/components/features/agents/AgentTriggerPanel.tsx), [AgentVisibilityPicker](../../admin/src/components/features/agents/AgentVisibilityPicker.tsx), [AgentsList](../../admin/src/components/features/agents/AgentsList.tsx), [AgentsTable](../../admin/src/components/features/agents/AgentsTable.tsx), [LearningRevisionEditor](../../admin/src/components/features/agents/LearningRevisionEditor.tsx), [PrivateAgentHomeLink](../../admin/src/components/features/agents/PrivateAgentHomeLink.tsx), [SubAgentTree](../../admin/src/components/features/agents/SubAgentTree.tsx), [SystemAgentBanner](../../admin/src/components/features/agents/SystemAgentBanner.tsx), [ToolExecutionLog](../../admin/src/components/features/agents/ToolExecutionLog.tsx)

**admin/src/components/features/agents/conversations**

[AgentConversationBrowser](../../admin/src/components/features/agents/conversations/AgentConversationBrowser.tsx), [AgentConversationList](../../admin/src/components/features/agents/conversations/AgentConversationList.tsx), [AgentConversationStart](../../admin/src/components/features/agents/conversations/AgentConversationStart.tsx), [AgentConversationsPanel](../../admin/src/components/features/agents/conversations/AgentConversationsPanel.tsx), [AgentSessionHome](../../admin/src/components/features/agents/conversations/AgentSessionHome.tsx), [SidebarConversationsBranch](../../admin/src/components/features/agents/conversations/SidebarConversationsBranch.tsx)

**admin/src/components/features/agents/designer**

[AgentCreationModeTabs](../../admin/src/components/features/agents/designer/AgentCreationModeTabs.tsx), [AgentModelField](../../admin/src/components/features/agents/designer/AgentModelField.tsx), [AgentSpeechFieldset](../../admin/src/components/features/agents/designer/AgentSpeechFieldset.tsx), [DesignerAssistantDock](../../admin/src/components/features/agents/designer/DesignerAssistantDock.tsx), [DesignerAssistantPanelContext](../../admin/src/components/features/agents/designer/DesignerAssistantPanelContext.tsx), [DesignerChat](../../admin/src/components/features/agents/designer/DesignerChat.tsx), [ModelCombobox](../../admin/src/components/features/agents/designer/ModelCombobox.tsx), [ModelUnavailableNotice](../../admin/src/components/features/agents/designer/ModelUnavailableNotice.tsx), [ToolGroupSwitch](../../admin/src/components/features/agents/designer/ToolGroupSwitch.tsx), [ToolPicker](../../admin/src/components/features/agents/designer/ToolPicker.tsx)

**admin/src/components/features/agents/page**

[AgentAboutTab](../../admin/src/components/features/agents/page/AgentAboutTab.tsx), [AgentAccessTab](../../admin/src/components/features/agents/page/AgentAccessTab.tsx), [AgentActivityTab](../../admin/src/components/features/agents/page/AgentActivityTab.tsx), [AgentConfigFields](../../admin/src/components/features/agents/page/AgentConfigFields.tsx), [AgentInstructionsTab](../../admin/src/components/features/agents/page/AgentInstructionsTab.tsx), [AgentLeaveGuard](../../admin/src/components/features/agents/page/AgentLeaveGuard.tsx), [AgentPage](../../admin/src/components/features/agents/page/AgentPage.tsx), [AgentPageHeader](../../admin/src/components/features/agents/page/AgentPageHeader.tsx), [AgentSaveLine](../../admin/src/components/features/agents/page/AgentSaveLine.tsx), [AgentSettingsTab](../../admin/src/components/features/agents/page/AgentSettingsTab.tsx), [AgentSkillsTab](../../admin/src/components/features/agents/page/AgentSkillsTab.tsx), [AgentSubAgentsTab](../../admin/src/components/features/agents/page/AgentSubAgentsTab.tsx), [AgentTelephoneVoiceSettings](../../admin/src/components/features/agents/page/AgentTelephoneVoiceSettings.tsx), [BuiltInAgentNote](../../admin/src/components/features/agents/page/BuiltInAgentNote.tsx), [NewAgentFlow](../../admin/src/components/features/agents/page/NewAgentFlow.tsx), [SpecialistJobRuns](../../admin/src/components/features/agents/page/SpecialistJobRuns.tsx), [SpecialistRelationshipEditor](../../admin/src/components/features/agents/page/SpecialistRelationshipEditor.tsx)

**admin/src/components/features/agents/setup**

[AgentDraftSummary](../../admin/src/components/features/agents/setup/AgentDraftSummary.tsx), [AgentPreviewBanner](../../admin/src/components/features/agents/setup/AgentPreviewBanner.tsx), [CapabilityChoice](../../admin/src/components/features/agents/setup/CapabilityChoice.tsx), [CapabilitySection](../../admin/src/components/features/agents/setup/CapabilitySection.tsx), [WebAccessSwitch](../../admin/src/components/features/agents/setup/WebAccessSwitch.tsx)

**admin/src/components/features/agents/todos**

[AgentTodosTab](../../admin/src/components/features/agents/todos/AgentTodosTab.tsx), [ScheduledTodoTemplate](../../admin/src/components/features/agents/todos/ScheduledTodoTemplate.tsx), [TodoInstanceCard](../../admin/src/components/features/agents/todos/TodoInstanceCard.tsx), [TodoItemEditor](../../admin/src/components/features/agents/todos/TodoItemEditor.tsx), [TodoStepMark](../../admin/src/components/features/agents/todos/TodoStepMark.tsx), [TodoTemplateCard](../../admin/src/components/features/agents/todos/TodoTemplateCard.tsx), [TodoThreadLink](../../admin/src/components/features/agents/todos/TodoThreadLink.tsx)

**admin/src/components/features/announcements**

[AnnouncementStrip](../../admin/src/components/features/announcements/AnnouncementStrip.tsx), [BannerEditor](../../admin/src/components/features/announcements/BannerEditor.tsx), [NewsContent](../../admin/src/components/features/announcements/NewsContent.tsx), [NewsEditorDialog](../../admin/src/components/features/announcements/NewsEditorDialog.tsx), [NewsNotificationBridge](../../admin/src/components/features/announcements/NewsNotificationBridge.tsx)

**admin/src/components/features/apps**

[AppAgentAccessList](../../admin/src/components/features/apps/AppAgentAccessList.tsx), [AppAgentsWithAccess](../../admin/src/components/features/apps/AppAgentsWithAccess.tsx), [AppBoardSourceAction](../../admin/src/components/features/apps/AppBoardSourceAction.tsx), [AppCapabilityList](../../admin/src/components/features/apps/AppCapabilityList.tsx), [AppCard](../../admin/src/components/features/apps/AppCard.tsx), [AppCategorySection](../../admin/src/components/features/apps/AppCategorySection.tsx), [AppConnectDialog](../../admin/src/components/features/apps/AppConnectDialog.tsx), [AppConnectTab](../../admin/src/components/features/apps/AppConnectTab.tsx), [AppConnectionsList](../../admin/src/components/features/apps/AppConnectionsList.tsx), [AppDetailHero](../../admin/src/components/features/apps/AppDetailHero.tsx), [AppDetailTabs](../../admin/src/components/features/apps/AppDetailTabs.tsx), [AppEditDialog](../../admin/src/components/features/apps/AppEditDialog.tsx), [AppEditFields](../../admin/src/components/features/apps/AppEditFields.tsx), [AppFeaturedStrip](../../admin/src/components/features/apps/AppFeaturedStrip.tsx), [AppIcon](../../admin/src/components/features/apps/AppIcon.tsx), [AppIconBadge](../../admin/src/components/features/apps/AppIconBadge.tsx), [AppLockControl](../../admin/src/components/features/apps/AppLockControl.tsx), [AppManageTab](../../admin/src/components/features/apps/AppManageTab.tsx), [AppOverviewTab](../../admin/src/components/features/apps/AppOverviewTab.tsx), [AppSecretDialog](../../admin/src/components/features/apps/AppSecretDialog.tsx), [AppTransportControl](../../admin/src/components/features/apps/AppTransportControl.tsx), [AppTrustBadge](../../admin/src/components/features/apps/AppTrustBadge.tsx), [AppsCatalogue](../../admin/src/components/features/apps/AppsCatalogue.tsx), [AppsToolbar](../../admin/src/components/features/apps/AppsToolbar.tsx), [ConnectProgress](../../admin/src/components/features/apps/ConnectProgress.tsx), [CustomAppDialog](../../admin/src/components/features/apps/CustomAppDialog.tsx), [IntegrationsShelf](../../admin/src/components/features/apps/IntegrationsShelf.tsx), [LockedAppsList](../../admin/src/components/features/apps/LockedAppsList.tsx)

**admin/src/components/features/audit**

[AuditEntryDetails](../../admin/src/components/features/audit/AuditEntryDetails.tsx), [AuditEventList](../../admin/src/components/features/audit/AuditEventList.tsx), [AuditFilters](../../admin/src/components/features/audit/AuditFilters.tsx), [AuditVerificationResult](../../admin/src/components/features/audit/AuditVerificationResult.tsx)

**admin/src/components/features/billing**

[BillingAttentionRefresh](../../admin/src/components/features/billing/BillingAttentionRefresh.tsx), [BillingFundingRequest](../../admin/src/components/features/billing/BillingFundingRequest.tsx), [BillingRecoveryNotice](../../admin/src/components/features/billing/BillingRecoveryNotice.tsx), [BillingRegionChoice](../../admin/src/components/features/billing/BillingRegionChoice.tsx), [UoaBillingAutoTopUpDialog](../../admin/src/components/features/billing/UoaBillingAutoTopUpDialog.tsx), [UoaBillingBuyCreditsDialog](../../admin/src/components/features/billing/UoaBillingBuyCreditsDialog.tsx), [UoaBillingCancellationDialog](../../admin/src/components/features/billing/UoaBillingCancellationDialog.tsx), [UoaBillingCreditsPanel](../../admin/src/components/features/billing/UoaBillingCreditsPanel.tsx), [UoaBillingRecurringAddonsPanel](../../admin/src/components/features/billing/UoaBillingRecurringAddonsPanel.tsx), [UoaBillingStatementDetails](../../admin/src/components/features/billing/UoaBillingStatementDetails.tsx), [UoaBillingStatementPanel](../../admin/src/components/features/billing/UoaBillingStatementPanel.tsx), [UoaBillingStatementParts](../../admin/src/components/features/billing/UoaBillingStatementParts.tsx)

**admin/src/components/features/browser-cloud**

[AgentBrowserGrantSwitch](../../admin/src/components/features/browser-cloud/AgentBrowserGrantSwitch.tsx), [AgentBrowserPanel](../../admin/src/components/features/browser-cloud/AgentBrowserPanel.tsx), [AgentScreenPanel](../../admin/src/components/features/browser-cloud/AgentScreenPanel.tsx), [AgentScreenViewer](../../admin/src/components/features/browser-cloud/AgentScreenViewer.tsx), [BrowserHandoffBar](../../admin/src/components/features/browser-cloud/BrowserHandoffBar.tsx), [BrowserHomepageField](../../admin/src/components/features/browser-cloud/BrowserHomepageField.tsx), [BrowserLastState](../../admin/src/components/features/browser-cloud/BrowserLastState.tsx), [BrowserNavigationControls](../../admin/src/components/features/browser-cloud/BrowserNavigationControls.tsx), [ChromeCookieImportDialog](../../admin/src/components/features/browser-cloud/ChromeCookieImportDialog.tsx), [CloudBrowserConnectionForm](../../admin/src/components/features/browser-cloud/CloudBrowserConnectionForm.tsx), [CloudBrowserPanel](../../admin/src/components/features/browser-cloud/CloudBrowserPanel.tsx), [DirectBrowserSession](../../admin/src/components/features/browser-cloud/DirectBrowserSession.tsx), [MyBrowserLoginsPanel](../../admin/src/components/features/browser-cloud/MyBrowserLoginsPanel.tsx), [browser-preview-status](../../admin/src/components/features/browser-cloud/browser-preview-status.tsx)

**admin/src/components/features/channels**

[AgentActivityTimeline](../../admin/src/components/features/channels/AgentActivityTimeline.tsx), [AgentCardBlocks](../../admin/src/components/features/channels/AgentCardBlocks.tsx), [AgentCardChoice](../../admin/src/components/features/channels/AgentCardChoice.tsx), [AgentCardDiagram](../../admin/src/components/features/channels/AgentCardDiagram.tsx), [AgentCardMessage](../../admin/src/components/features/channels/AgentCardMessage.tsx), [AgentCardSecret](../../admin/src/components/features/channels/AgentCardSecret.tsx), [AgentCardSignIn](../../admin/src/components/features/channels/AgentCardSignIn.tsx), [AgentHandoffDoorway](../../admin/src/components/features/channels/AgentHandoffDoorway.tsx), [AgentLivenessHint](../../admin/src/components/features/channels/AgentLivenessHint.tsx), [AllowedByRuleCard](../../admin/src/components/features/channels/AllowedByRuleCard.tsx), [AnnouncementConfirmationControl](../../admin/src/components/features/channels/AnnouncementConfirmationControl.tsx), [AppSetupCard](../../admin/src/components/features/channels/AppSetupCard.tsx), [AppSetupOwnApp](../../admin/src/components/features/channels/AppSetupOwnApp.tsx), [ApprovalGate](../../admin/src/components/features/channels/ApprovalGate.tsx), [CallerCallDialog](../../admin/src/components/features/channels/CallerCallDialog.tsx), [ChannelAgentGlyph](../../admin/src/components/features/channels/ChannelAgentGlyph.tsx), [ChannelAgentInfoDrawer](../../admin/src/components/features/channels/ChannelAgentInfoDrawer.tsx), [ChannelAutomationsPanel](../../admin/src/components/features/channels/ChannelAutomationsPanel.tsx), [ChannelComposer](../../admin/src/components/features/channels/ChannelComposer.tsx), [ChannelFavoriteButton](../../admin/src/components/features/channels/ChannelFavoriteButton.tsx), [ChannelHeader](../../admin/src/components/features/channels/ChannelHeader.tsx), [ChannelLiveStreamTail](../../admin/src/components/features/channels/ChannelLiveStreamTail.tsx), [ChannelMessageActions](../../admin/src/components/features/channels/ChannelMessageActions.tsx), [ChannelMessageBody](../../admin/src/components/features/channels/ChannelMessageBody.tsx), [ChannelMessageFeed](../../admin/src/components/features/channels/ChannelMessageFeed.tsx), [ChannelMessageRow](../../admin/src/components/features/channels/ChannelMessageRow.tsx), [ChannelPostRefusal](../../admin/src/components/features/channels/ChannelPostRefusal.tsx), [ChannelSearchPanel](../../admin/src/components/features/channels/ChannelSearchPanel.tsx), [ChannelTabBar](../../admin/src/components/features/channels/ChannelTabBar.tsx), [ChannelTabPanels](../../admin/src/components/features/channels/ChannelTabPanels.tsx), [ChannelTransientMessageRows](../../admin/src/components/features/channels/ChannelTransientMessageRows.tsx), [ChannelUserInfoDrawer](../../admin/src/components/features/channels/ChannelUserInfoDrawer.tsx), [ChatCardShell](../../admin/src/components/features/channels/ChatCardShell.tsx), [CollapsibleMessageText](../../admin/src/components/features/channels/CollapsibleMessageText.tsx), [CommsConnectCard](../../admin/src/components/features/channels/CommsConnectCard.tsx), [ComposerAttachments](../../admin/src/components/features/channels/ComposerAttachments.tsx), [ComposerEmojiButton](../../admin/src/components/features/channels/ComposerEmojiButton.tsx), [ConversationCard](../../admin/src/components/features/channels/ConversationCard.tsx), [DocumentRefChip](../../admin/src/components/features/channels/DocumentRefChip.tsx), [DocumentStreamChip](../../admin/src/components/features/channels/DocumentStreamChip.tsx), [DocumentStreamDialog](../../admin/src/components/features/channels/DocumentStreamDialog.tsx), [DocumentStreamLeaveConfirm](../../admin/src/components/features/channels/DocumentStreamLeaveConfirm.tsx), [DocumentTargetBar](../../admin/src/components/features/channels/DocumentTargetBar.tsx), [DraftComposerAttachments](../../admin/src/components/features/channels/DraftComposerAttachments.tsx), [EmailAccountConnectCard](../../admin/src/components/features/channels/EmailAccountConnectCard.tsx), [EmailChatCard](../../admin/src/components/features/channels/EmailChatCard.tsx), [ExternalAgentIntro](../../admin/src/components/features/channels/ExternalAgentIntro.tsx), [FeedDateDivider](../../admin/src/components/features/channels/FeedDateDivider.tsx), [GmailDraftCard](../../admin/src/components/features/channels/GmailDraftCard.tsx), [GoalControls](../../admin/src/components/features/channels/GoalControls.tsx), [GoogleScopeRequestCard](../../admin/src/components/features/channels/GoogleScopeRequestCard.tsx), [MailApprovalForm](../../admin/src/components/features/channels/MailApprovalForm.tsx), [MailDraftForm](../../admin/src/components/features/channels/MailDraftForm.tsx), [MailSurfaceDoorway](../../admin/src/components/features/channels/MailSurfaceDoorway.tsx), [MailboxSendApprovalPreview](../../admin/src/components/features/channels/MailboxSendApprovalPreview.tsx), [MarkdownEditInput](../../admin/src/components/features/channels/MarkdownEditInput.tsx), [MentionInviteDialog](../../admin/src/components/features/channels/MentionInviteDialog.tsx), [MessageAuthorAvatar](../../admin/src/components/features/channels/MessageAuthorAvatar.tsx), [MessageMarkdown](../../admin/src/components/features/channels/MessageMarkdown.tsx), [MessageRefChip](../../admin/src/components/features/channels/MessageRefChip.tsx), [MessageUiCards](../../admin/src/components/features/channels/MessageUiCards.tsx), [OutcomeJobMessage](../../admin/src/components/features/channels/OutcomeJobMessage.tsx), [ProjectedThreadMessage](../../admin/src/components/features/channels/ProjectedThreadMessage.tsx), [ReactionPills](../../admin/src/components/features/channels/ReactionPills.tsx), [RestrictedMessageCard](../../admin/src/components/features/channels/RestrictedMessageCard.tsx), [RunRestart](../../admin/src/components/features/channels/RunRestart.tsx), [RunStopContinue](../../admin/src/components/features/channels/RunStopContinue.tsx), [SecretCaptureDialog](../../admin/src/components/features/channels/SecretCaptureDialog.tsx), [SpecialistTeamMessage](../../admin/src/components/features/channels/SpecialistTeamMessage.tsx), [StreamingMarkdown](../../admin/src/components/features/channels/StreamingMarkdown.tsx), [TaskListPresentation](../../admin/src/components/features/channels/TaskListPresentation.tsx), [TaskPresentation](../../admin/src/components/features/channels/TaskPresentation.tsx), [ThinkingBubble](../../admin/src/components/features/channels/ThinkingBubble.tsx), [ThoughtPersonRow](../../admin/src/components/features/channels/ThoughtPersonRow.tsx), [ThoughtProcessComposer](../../admin/src/components/features/channels/ThoughtProcessComposer.tsx), [ThoughtProcessDialog](../../admin/src/components/features/channels/ThoughtProcessDialog.tsx), [ThoughtProcessTimeline](../../admin/src/components/features/channels/ThoughtProcessTimeline.tsx), [TicketDialogOverChat](../../admin/src/components/features/channels/TicketDialogOverChat.tsx), [TicketPublicationApprovalPreview](../../admin/src/components/features/channels/TicketPublicationApprovalPreview.tsx), [TodoProgressCard](../../admin/src/components/features/channels/TodoProgressCard.tsx), [VoiceCallDialog](../../admin/src/components/features/channels/VoiceCallDialog.tsx), [VoiceCallMessage](../../admin/src/components/features/channels/VoiceCallMessage.tsx), [VoiceDictationControl](../../admin/src/components/features/channels/VoiceDictationControl.tsx), [VoiceTranscriptDialog](../../admin/src/components/features/channels/VoiceTranscriptDialog.tsx), [WebSearchResultsCard](../../admin/src/components/features/channels/WebSearchResultsCard.tsx), [WorkflowPreviewCard](../../admin/src/components/features/channels/WorkflowPreviewCard.tsx), [WorkflowRunCard](../../admin/src/components/features/channels/WorkflowRunCard.tsx), [useChannelMessageActions](../../admin/src/components/features/channels/useChannelMessageActions.tsx), [useFeedSteering](../../admin/src/components/features/channels/useFeedSteering.tsx), [useThoughtProcessDialog](../../admin/src/components/features/channels/useThoughtProcessDialog.tsx)

**admin/src/components/features/channels/details**

[ConversationDetails](../../admin/src/components/features/channels/details/ConversationDetails.tsx), [ConversationReminders](../../admin/src/components/features/channels/details/ConversationReminders.tsx), [DetailsAgents](../../admin/src/components/features/channels/details/DetailsAgents.tsx), [DetailsDoorways](../../admin/src/components/features/channels/details/DetailsDoorways.tsx), [DetailsGeneral](../../admin/src/components/features/channels/details/DetailsGeneral.tsx), [DetailsNotifications](../../admin/src/components/features/channels/details/DetailsNotifications.tsx), [DetailsPeople](../../admin/src/components/features/channels/details/DetailsPeople.tsx), [DetailsResponses](../../admin/src/components/features/channels/details/DetailsResponses.tsx), [DetailsRoomForm](../../admin/src/components/features/channels/details/DetailsRoomForm.tsx), [DetailsRoomLifecycle](../../admin/src/components/features/channels/details/DetailsRoomLifecycle.tsx)

**admin/src/components/features/channels/panels**

[ChannelAgentPanel](../../admin/src/components/features/channels/panels/ChannelAgentPanel.tsx), [ChannelAgentsPanel](../../admin/src/components/features/channels/panels/ChannelAgentsPanel.tsx), [ChannelFilesPanel](../../admin/src/components/features/channels/panels/ChannelFilesPanel.tsx), [ChannelPersonalAssistantPresences](../../admin/src/components/features/channels/panels/ChannelPersonalAssistantPresences.tsx)

**admin/src/components/features/channels/thread-panel**

[ReplySummaryBar](../../admin/src/components/features/channels/thread-panel/ReplySummaryBar.tsx), [ThreadReplyPanel](../../admin/src/components/features/channels/thread-panel/ThreadReplyPanel.tsx)

**admin/src/components/features/channels/tool-rail**

[ChatToolDock](../../admin/src/components/features/channels/tool-rail/ChatToolDock.tsx), [ChatToolRail](../../admin/src/components/features/channels/tool-rail/ChatToolRail.tsx)

**admin/src/components/features/channels/workspace**

[ChannelConversationSurface](../../admin/src/components/features/channels/workspace/ChannelConversationSurface.tsx), [ChannelInfoDrawers](../../admin/src/components/features/channels/workspace/ChannelInfoDrawers.tsx), [ChannelOverlays](../../admin/src/components/features/channels/workspace/ChannelOverlays.tsx), [ChannelWorkspace](../../admin/src/components/features/channels/workspace/ChannelWorkspace.tsx), [ConversationSurfaceHeader](../../admin/src/components/features/channels/workspace/ConversationSurfaceHeader.tsx), [useChannelMentions](../../admin/src/components/features/channels/workspace/useChannelMentions.tsx), [useConversationDetails](../../admin/src/components/features/channels/workspace/useConversationDetails.tsx), [useExecutorRunLauncher](../../admin/src/components/features/channels/workspace/useExecutorRunLauncher.tsx)

**admin/src/components/features/comms**

[AddChannelDialog](../../admin/src/components/features/comms/AddChannelDialog.tsx), [CommsAgentLine](../../admin/src/components/features/comms/CommsAgentLine.tsx), [CommsAssigneePicker](../../admin/src/components/features/comms/CommsAssigneePicker.tsx), [CommsComposerFiles](../../admin/src/components/features/comms/CommsComposerFiles.tsx), [CommsComposerSender](../../admin/src/components/features/comms/CommsComposerSender.tsx), [CommsConversationComposer](../../admin/src/components/features/comms/CommsConversationComposer.tsx), [CommsCrmSuggestionCard](../../admin/src/components/features/comms/CommsCrmSuggestionCard.tsx), [CommsCrmSuggestionTargetPicker](../../admin/src/components/features/comms/CommsCrmSuggestionTargetPicker.tsx), [CommsDeliveryTicks](../../admin/src/components/features/comms/CommsDeliveryTicks.tsx), [CommsEmailDraftDialog](../../admin/src/components/features/comms/CommsEmailDraftDialog.tsx), [CommsInboxChips](../../admin/src/components/features/comms/CommsInboxChips.tsx), [CommsMailDraftReview](../../admin/src/components/features/comms/CommsMailDraftReview.tsx), [CommsMessageAttachments](../../admin/src/components/features/comms/CommsMessageAttachments.tsx), [CommsMessageBubble](../../admin/src/components/features/comms/CommsMessageBubble.tsx), [CommsMessageGroup](../../admin/src/components/features/comms/CommsMessageGroup.tsx), [CommsProviderMark](../../admin/src/components/features/comms/CommsProviderMark.tsx), [CommsQueue](../../admin/src/components/features/comms/CommsQueue.tsx), [CommsQueueHeader](../../admin/src/components/features/comms/CommsQueueHeader.tsx), [CommsQueueRow](../../admin/src/components/features/comms/CommsQueueRow.tsx), [CommsReader](../../admin/src/components/features/comms/CommsReader.tsx), [CommsReplyContext](../../admin/src/components/features/comms/CommsReplyContext.tsx), [CommsReplyStatus](../../admin/src/components/features/comms/CommsReplyStatus.tsx), [CommsSenderActivity](../../admin/src/components/features/comms/CommsSenderActivity.tsx), [CommsSenderComposer](../../admin/src/components/features/comms/CommsSenderComposer.tsx), [CommsSenderReader](../../admin/src/components/features/comms/CommsSenderReader.tsx), [CommsStateControl](../../admin/src/components/features/comms/CommsStateControl.tsx), [CommsTeamTranslationGroup](../../admin/src/components/features/comms/CommsTeamTranslationGroup.tsx), [CommsTimeline](../../admin/src/components/features/comms/CommsTimeline.tsx), [CustomerAvatarFace](../../admin/src/components/features/comms/CustomerAvatarFace.tsx), [CustomerContextPanel](../../admin/src/components/features/comms/CustomerContextPanel.tsx), [CustomerIdentityTile](../../admin/src/components/features/comms/CustomerIdentityTile.tsx), [FilterChipList](../../admin/src/components/features/comms/FilterChipList.tsx), [LanguagePicker](../../admin/src/components/features/comms/LanguagePicker.tsx), [LifecycleStageMark](../../admin/src/components/features/comms/LifecycleStageMark.tsx), [NewCommsConversation](../../admin/src/components/features/comms/NewCommsConversation.tsx), [SaveAsReply](../../admin/src/components/features/comms/SaveAsReply.tsx), [SavedReplyPicker](../../admin/src/components/features/comms/SavedReplyPicker.tsx), [SmsSegmentEstimate](../../admin/src/components/features/comms/SmsSegmentEstimate.tsx)

**admin/src/components/features/comms/add-contacts**

[AddContactsDialog](../../admin/src/components/features/comms/add-contacts/AddContactsDialog.tsx), [AddingSteps](../../admin/src/components/features/comms/add-contacts/AddingSteps.tsx), [FileDropField](../../admin/src/components/features/comms/add-contacts/FileDropField.tsx), [ImportSourcePanel](../../admin/src/components/features/comms/add-contacts/ImportSourcePanel.tsx), [ImportWorkSteps](../../admin/src/components/features/comms/add-contacts/ImportWorkSteps.tsx), [ListChooser](../../admin/src/components/features/comms/add-contacts/ListChooser.tsx), [PasteTextPanel](../../admin/src/components/features/comms/add-contacts/PasteTextPanel.tsx), [ReviewPeopleStep](../../admin/src/components/features/comms/add-contacts/ReviewPeopleStep.tsx), [SavedSpreadsheetPicker](../../admin/src/components/features/comms/add-contacts/SavedSpreadsheetPicker.tsx)

**admin/src/components/features/comms/contact-forms**

[ContactFieldsEditor](../../admin/src/components/features/comms/contact-forms/ContactFieldsEditor.tsx), [ContactFormDialogs](../../admin/src/components/features/comms/contact-forms/ContactFormDialogs.tsx), [ContactFormEmbedTab](../../admin/src/components/features/comms/contact-forms/ContactFormEmbedTab.tsx), [ContactFormScreen](../../admin/src/components/features/comms/contact-forms/ContactFormScreen.tsx), [ContactFormSetup](../../admin/src/components/features/comms/contact-forms/ContactFormSetup.tsx), [ContactFormsHome](../../admin/src/components/features/comms/contact-forms/ContactFormsHome.tsx), [ContactSubmissionsTab](../../admin/src/components/features/comms/contact-forms/ContactSubmissionsTab.tsx), [SubmissionDialog](../../admin/src/components/features/comms/contact-forms/SubmissionDialog.tsx)

**admin/src/components/features/comms/contact-forms/public**

[ContactPage](../../admin/src/components/features/comms/contact-forms/public/ContactPage.tsx)

**admin/src/components/features/comms/contacts**

[AssignmentDialog](../../admin/src/components/features/comms/contacts/AssignmentDialog.tsx), [ContactDialogs](../../admin/src/components/features/comms/contacts/ContactDialogs.tsx), [ContactLanguagePolicySection](../../admin/src/components/features/comms/contacts/ContactLanguagePolicySection.tsx), [ContactListDialogs](../../admin/src/components/features/comms/contacts/ContactListDialogs.tsx), [ContactNotices](../../admin/src/components/features/comms/contacts/ContactNotices.tsx), [ContactPickerDialog](../../admin/src/components/features/comms/contacts/ContactPickerDialog.tsx), [ContactSections](../../admin/src/components/features/comms/contacts/ContactSections.tsx), [ContactsTable](../../admin/src/components/features/comms/contacts/ContactsTable.tsx), [CreatePersonDialog](../../admin/src/components/features/comms/contacts/CreatePersonDialog.tsx), [EvidenceSummary](../../admin/src/components/features/comms/contacts/EvidenceSummary.tsx), [IdentityRow](../../admin/src/components/features/comms/contacts/IdentityRow.tsx), [MergeReviewDialog](../../admin/src/components/features/comms/contacts/MergeReviewDialog.tsx), [MergeReviewParts](../../admin/src/components/features/comms/contacts/MergeReviewParts.tsx), [NotInCrmNotice](../../admin/src/components/features/comms/contacts/NotInCrmNotice.tsx), [PeopleEmpty](../../admin/src/components/features/comms/contacts/PeopleEmpty.tsx), [ProviderMarks](../../admin/src/components/features/comms/contacts/ProviderMarks.tsx), [SuggestionRow](../../admin/src/components/features/comms/contacts/SuggestionRow.tsx), [SuggestionsView](../../admin/src/components/features/comms/contacts/SuggestionsView.tsx), [UnlinkedContacts](../../admin/src/components/features/comms/contacts/UnlinkedContacts.tsx)

**admin/src/components/features/comms/crm-records**

[CreateBusinessDialog](../../admin/src/components/features/comms/crm-records/CreateBusinessDialog.tsx), [CreateCrmRecordBody](../../admin/src/components/features/comms/crm-records/CreateCrmRecordBody.tsx), [CreateCrmRecordDialog](../../admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx), [CreateCrmRecordForm](../../admin/src/components/features/comms/crm-records/CreateCrmRecordForm.tsx), [CrmAffiliationEnd](../../admin/src/components/features/comms/crm-records/CrmAffiliationEnd.tsx), [CrmArchiveFieldDialog](../../admin/src/components/features/comms/crm-records/CrmArchiveFieldDialog.tsx), [CrmAssignedChannels](../../admin/src/components/features/comms/crm-records/CrmAssignedChannels.tsx), [CrmCompositeInputs](../../admin/src/components/features/comms/crm-records/CrmCompositeInputs.tsx), [CrmDirectoryPage](../../admin/src/components/features/comms/crm-records/CrmDirectoryPage.tsx), [CrmFieldControl](../../admin/src/components/features/comms/crm-records/CrmFieldControl.tsx), [CrmFieldDefinitionDialog](../../admin/src/components/features/comms/crm-records/CrmFieldDefinitionDialog.tsx), [CrmJsonInputs](../../admin/src/components/features/comms/crm-records/CrmJsonInputs.tsx), [CrmJsonSchemaBuilder](../../admin/src/components/features/comms/crm-records/CrmJsonSchemaBuilder.tsx), [CrmMultiValueInput](../../admin/src/components/features/comms/crm-records/CrmMultiValueInput.tsx), [CrmMutationFeedback](../../admin/src/components/features/comms/crm-records/CrmMutationFeedback.tsx), [CrmObjectDefinitionDialog](../../admin/src/components/features/comms/crm-records/CrmObjectDefinitionDialog.tsx), [CrmOpeningHoursInput](../../admin/src/components/features/comms/crm-records/CrmOpeningHoursInput.tsx), [CrmPersonAffiliations](../../admin/src/components/features/comms/crm-records/CrmPersonAffiliations.tsx), [CrmReadOnlyValue](../../admin/src/components/features/comms/crm-records/CrmReadOnlyValue.tsx), [CrmRecordDetail](../../admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx), [CrmRecordFields](../../admin/src/components/features/comms/crm-records/CrmRecordFields.tsx), [CrmRecordForm](../../admin/src/components/features/comms/crm-records/CrmRecordForm.tsx), [CrmReferenceInput](../../admin/src/components/features/comms/crm-records/CrmReferenceInput.tsx), [CrmRelatedRecords](../../admin/src/components/features/comms/crm-records/CrmRelatedRecords.tsx), [CrmTeamSelect](../../admin/src/components/features/comms/crm-records/CrmTeamSelect.tsx), [LifecycleStageEditor](../../admin/src/components/features/comms/crm-records/LifecycleStageEditor.tsx), [LifecycleStageSelect](../../admin/src/components/features/comms/crm-records/LifecycleStageSelect.tsx), [directory-columns](../../admin/src/components/features/comms/crm-records/directory-columns.tsx)

**admin/src/components/features/comms/dashboard**

[ConversationsCard](../../admin/src/components/features/comms/dashboard/ConversationsCard.tsx), [DashboardCard](../../admin/src/components/features/comms/dashboard/DashboardCard.tsx), [InboxCard](../../admin/src/components/features/comms/dashboard/InboxCard.tsx), [LifecycleSection](../../admin/src/components/features/comms/dashboard/LifecycleSection.tsx), [MergeSuggestionsCard](../../admin/src/components/features/comms/dashboard/MergeSuggestionsCard.tsx), [TeamMembersCard](../../admin/src/components/features/comms/dashboard/TeamMembersCard.tsx)

**admin/src/components/features/comms/import**

[ImportCounts](../../admin/src/components/features/comms/import/ImportCounts.tsx), [ImportMappingStep](../../admin/src/components/features/comms/import/ImportMappingStep.tsx), [ImportReceipts](../../admin/src/components/features/comms/import/ImportReceipts.tsx), [ImportSheetStep](../../admin/src/components/features/comms/import/ImportSheetStep.tsx)

**admin/src/components/features/comms/newsletter**

[AudiencePanel](../../admin/src/components/features/comms/newsletter/AudiencePanel.tsx), [CampaignDialogs](../../admin/src/components/features/comms/newsletter/CampaignDialogs.tsx), [CampaignReport](../../admin/src/components/features/comms/newsletter/CampaignReport.tsx), [CampaignScreen](../../admin/src/components/features/comms/newsletter/CampaignScreen.tsx), [CampaignSetup](../../admin/src/components/features/comms/newsletter/CampaignSetup.tsx), [CampaignsTable](../../admin/src/components/features/comms/newsletter/CampaignsTable.tsx), [DraftPictures](../../admin/src/components/features/comms/newsletter/DraftPictures.tsx), [FirstDayChart](../../admin/src/components/features/comms/newsletter/FirstDayChart.tsx), [NewCampaignDialog](../../admin/src/components/features/comms/newsletter/NewCampaignDialog.tsx), [NewsletterHelpRail](../../admin/src/components/features/comms/newsletter/NewsletterHelpRail.tsx), [NewsletterHome](../../admin/src/components/features/comms/newsletter/NewsletterHome.tsx), [NewsletterRecordBlock](../../admin/src/components/features/comms/newsletter/NewsletterRecordBlock.tsx), [NewsletterSettingsTab](../../admin/src/components/features/comms/newsletter/NewsletterSettingsTab.tsx), [PerformanceTab](../../admin/src/components/features/comms/newsletter/PerformanceTab.tsx), [RecipientsTab](../../admin/src/components/features/comms/newsletter/RecipientsTab.tsx), [RecipientsTable](../../admin/src/components/features/comms/newsletter/RecipientsTable.tsx), [ReportOverview](../../admin/src/components/features/comms/newsletter/ReportOverview.tsx), [ResendDialog](../../admin/src/components/features/comms/newsletter/ResendDialog.tsx), [ResumeDialog](../../admin/src/components/features/comms/newsletter/ResumeDialog.tsx), [SavedFields](../../admin/src/components/features/comms/newsletter/SavedFields.tsx), [SendDialogs](../../admin/src/components/features/comms/newsletter/SendDialogs.tsx), [SendingProgress](../../admin/src/components/features/comms/newsletter/SendingProgress.tsx), [SetupRows](../../admin/src/components/features/comms/newsletter/SetupRows.tsx), [StartEmailDialog](../../admin/src/components/features/comms/newsletter/StartEmailDialog.tsx), [StartingPoints](../../admin/src/components/features/comms/newsletter/StartingPoints.tsx), [SubscriberAlertSettings](../../admin/src/components/features/comms/newsletter/SubscriberAlertSettings.tsx)

**admin/src/components/features/comms/newsletter/builder**

[BlockList](../../admin/src/components/features/comms/newsletter/builder/BlockList.tsx), [BuilderActionBar](../../admin/src/components/features/comms/newsletter/builder/BuilderActionBar.tsx), [BuilderDesigner](../../admin/src/components/features/comms/newsletter/builder/BuilderDesigner.tsx), [BuilderLayout](../../admin/src/components/features/comms/newsletter/builder/BuilderLayout.tsx), [NewsletterBuilder](../../admin/src/components/features/comms/newsletter/builder/NewsletterBuilder.tsx), [NewsletterEditor](../../admin/src/components/features/comms/newsletter/builder/NewsletterEditor.tsx), [PicturePicker](../../admin/src/components/features/comms/newsletter/builder/PicturePicker.tsx), [builder-config](../../admin/src/components/features/comms/newsletter/builder/builder-config.tsx), [canvas-blocks](../../admin/src/components/features/comms/newsletter/builder/canvas-blocks.tsx), [newsletter-surfaces](../../admin/src/components/features/comms/newsletter/builder/newsletter-surfaces.tsx), [pictures](../../admin/src/components/features/comms/newsletter/builder/pictures.tsx), [rich-text-menu](../../admin/src/components/features/comms/newsletter/builder/rich-text-menu.tsx)

**admin/src/components/features/comms/newsletter/builder/fields**

[ColorField](../../admin/src/components/features/comms/newsletter/builder/fields/ColorField.tsx), [FontField](../../admin/src/components/features/comms/newsletter/builder/fields/FontField.tsx), [PictureField](../../admin/src/components/features/comms/newsletter/builder/fields/PictureField.tsx)

**admin/src/components/features/comms/newsletter/email**

[EmailHtmlFrame](../../admin/src/components/features/comms/newsletter/email/EmailHtmlFrame.tsx), [EmailPreviewDialog](../../admin/src/components/features/comms/newsletter/email/EmailPreviewDialog.tsx), [EmailThumbnail](../../admin/src/components/features/comms/newsletter/email/EmailThumbnail.tsx), [EmailWireframe](../../admin/src/components/features/comms/newsletter/email/EmailWireframe.tsx)

**admin/src/components/features/comms/newsletter/email-builder**

[MockNewsletterDesignerChat](../../admin/src/components/features/comms/newsletter/email-builder/MockNewsletterDesignerChat.tsx), [NewsletterDesignerChat](../../admin/src/components/features/comms/newsletter/email-builder/NewsletterDesignerChat.tsx)

**admin/src/components/features/comms/newsletter/public**

[SubscribePage](../../admin/src/components/features/comms/newsletter/public/SubscribePage.tsx), [UnsubscribePage](../../admin/src/components/features/comms/newsletter/public/UnsubscribePage.tsx)

**admin/src/components/features/comms/newsletter/signup**

[ChallengeSettings](../../admin/src/components/features/comms/newsletter/signup/ChallengeSettings.tsx), [ConsentBlock](../../admin/src/components/features/comms/newsletter/signup/ConsentBlock.tsx), [NewSignupFormDialog](../../admin/src/components/features/comms/newsletter/signup/NewSignupFormDialog.tsx), [SignupEmbedTab](../../admin/src/components/features/comms/newsletter/signup/SignupEmbedTab.tsx), [SignupFieldsEditor](../../admin/src/components/features/comms/newsletter/signup/SignupFieldsEditor.tsx), [SignupFormDialogs](../../admin/src/components/features/comms/newsletter/signup/SignupFormDialogs.tsx), [SignupFormPreview](../../admin/src/components/features/comms/newsletter/signup/SignupFormPreview.tsx), [SignupFormScreen](../../admin/src/components/features/comms/newsletter/signup/SignupFormScreen.tsx), [SignupFormSetup](../../admin/src/components/features/comms/newsletter/signup/SignupFormSetup.tsx), [SignupFormsTab](../../admin/src/components/features/comms/newsletter/signup/SignupFormsTab.tsx), [SignupFormsTable](../../admin/src/components/features/comms/newsletter/signup/SignupFormsTable.tsx), [SignupsTab](../../admin/src/components/features/comms/newsletter/signup/SignupsTab.tsx), [SignupsTable](../../admin/src/components/features/comms/newsletter/signup/SignupsTable.tsx), [WebsiteChannels](../../admin/src/components/features/comms/newsletter/signup/WebsiteChannels.tsx)

**admin/src/components/features/comms/person**

[PersonSections](../../admin/src/components/features/comms/person/PersonSections.tsx), [usePersonRecord](../../admin/src/components/features/comms/person/usePersonRecord.tsx)

**admin/src/components/features/comms/public-forms**

[HostedFormMount](../../admin/src/components/features/comms/public-forms/HostedFormMount.tsx), [PublicFormEmbed](../../admin/src/components/features/comms/public-forms/PublicFormEmbed.tsx), [PublicFormGroups](../../admin/src/components/features/comms/public-forms/PublicFormGroups.tsx), [PublicFormPreview](../../admin/src/components/features/comms/public-forms/PublicFormPreview.tsx)

**admin/src/components/features/comms/setup**

[ClientsHelpRail](../../admin/src/components/features/comms/setup/ClientsHelpRail.tsx), [ClientsIntroDialog](../../admin/src/components/features/comms/setup/ClientsIntroDialog.tsx), [ClientsSetupGuide](../../admin/src/components/features/comms/setup/ClientsSetupGuide.tsx)

**admin/src/components/features/comms/website-chat**

[TextSetting](../../admin/src/components/features/comms/website-chat/TextSetting.tsx), [WebsiteChatCreateForm](../../admin/src/components/features/comms/website-chat/WebsiteChatCreateForm.tsx), [WebsiteChatHelpRail](../../admin/src/components/features/comms/website-chat/WebsiteChatHelpRail.tsx), [WebsiteChatInstallSection](../../admin/src/components/features/comms/website-chat/WebsiteChatInstallSection.tsx), [WebsiteChatIntakeSection](../../admin/src/components/features/comms/website-chat/WebsiteChatIntakeSection.tsx), [WebsiteChatLimitsSection](../../admin/src/components/features/comms/website-chat/WebsiteChatLimitsSection.tsx), [WebsiteChatLookSection](../../admin/src/components/features/comms/website-chat/WebsiteChatLookSection.tsx), [WebsiteChatMarkPicker](../../admin/src/components/features/comms/website-chat/WebsiteChatMarkPicker.tsx), [WebsiteChatPreview](../../admin/src/components/features/comms/website-chat/WebsiteChatPreview.tsx)

**admin/src/components/features/connected-mail**

[ConnectMailboxDialog](../../admin/src/components/features/connected-mail/ConnectMailboxDialog.tsx), [ConnectedMailAccounts](../../admin/src/components/features/connected-mail/ConnectedMailAccounts.tsx), [ConnectedMailCompose](../../admin/src/components/features/connected-mail/ConnectedMailCompose.tsx), [ConnectedMailComposeDialog](../../admin/src/components/features/connected-mail/ConnectedMailComposeDialog.tsx), [ConnectedMailConversation](../../admin/src/components/features/connected-mail/ConnectedMailConversation.tsx), [GmailSendOutcomePanel](../../admin/src/components/features/connected-mail/GmailSendOutcomePanel.tsx), [GmailUnsupportedDraftPanel](../../admin/src/components/features/connected-mail/GmailUnsupportedDraftPanel.tsx), [MailboxListHeader](../../admin/src/components/features/connected-mail/MailboxListHeader.tsx), [MailboxProblemPanel](../../admin/src/components/features/connected-mail/MailboxProblemPanel.tsx)

**admin/src/components/features/dashboards**

[AddWidgetPanel](../../admin/src/components/features/dashboards/AddWidgetPanel.tsx), [DashboardCanvas](../../admin/src/components/features/dashboards/DashboardCanvas.tsx), [DashboardConversation](../../admin/src/components/features/dashboards/DashboardConversation.tsx), [DashboardGrid](../../admin/src/components/features/dashboards/DashboardGrid.tsx), [DashboardMetricIcon](../../admin/src/components/features/dashboards/DashboardMetricIcon.tsx), [DashboardPresentation](../../admin/src/components/features/dashboards/DashboardPresentation.tsx), [DashboardRealtimeProvider](../../admin/src/components/features/dashboards/DashboardRealtimeProvider.tsx), [DashboardVersionsPanel](../../admin/src/components/features/dashboards/DashboardVersionsPanel.tsx), [DashboardWidgetCard](../../admin/src/components/features/dashboards/DashboardWidgetCard.tsx), [DashboardWorkspacePanel](../../admin/src/components/features/dashboards/DashboardWorkspacePanel.tsx), [EmbeddedWidget](../../admin/src/components/features/dashboards/EmbeddedWidget.tsx), [ScaledDashboard](../../admin/src/components/features/dashboards/ScaledDashboard.tsx), [WidgetAdditionalCharts](../../admin/src/components/features/dashboards/WidgetAdditionalCharts.tsx), [WidgetCharts](../../admin/src/components/features/dashboards/WidgetCharts.tsx), [WidgetFrame](../../admin/src/components/features/dashboards/WidgetFrame.tsx), [WidgetPanels](../../admin/src/components/features/dashboards/WidgetPanels.tsx)

**admin/src/components/features/deep-crm**

[DeepCrmApprovalCard](../../admin/src/components/features/deep-crm/DeepCrmApprovalCard.tsx), [DeepCrmCapabilityGroups](../../admin/src/components/features/deep-crm/DeepCrmCapabilityGroups.tsx), [DeepCrmTeamControls](../../admin/src/components/features/deep-crm/DeepCrmTeamControls.tsx)

**admin/src/components/features/deep-water**

[BriefAnalysisSummary](../../admin/src/components/features/deep-water/BriefAnalysisSummary.tsx), [BriefConversation](../../admin/src/components/features/deep-water/BriefConversation.tsx), [BriefIdentityNotice](../../admin/src/components/features/deep-water/BriefIdentityNotice.tsx), [BriefOpenQuestions](../../admin/src/components/features/deep-water/BriefOpenQuestions.tsx), [BriefPillarsEditor](../../admin/src/components/features/deep-water/BriefPillarsEditor.tsx), [BriefSettingsEditor](../../admin/src/components/features/deep-water/BriefSettingsEditor.tsx), [BriefStartBar](../../admin/src/components/features/deep-water/BriefStartBar.tsx), [BriefWorkspace](../../admin/src/components/features/deep-water/BriefWorkspace.tsx), [DeepWaterTeamControls](../../admin/src/components/features/deep-water/DeepWaterTeamControls.tsx), [ResearchArtifactActions](../../admin/src/components/features/deep-water/ResearchArtifactActions.tsx), [ResearchBriefDialog](../../admin/src/components/features/deep-water/ResearchBriefDialog.tsx), [ResearchBriefHost](../../admin/src/components/features/deep-water/ResearchBriefHost.tsx), [ResearchBriefNewForm](../../admin/src/components/features/deep-water/ResearchBriefNewForm.tsx), [ResearchProgress](../../admin/src/components/features/deep-water/ResearchProgress.tsx), [ResearchReadinessScreen](../../admin/src/components/features/deep-water/ResearchReadinessScreen.tsx), [ResearchReportReader](../../admin/src/components/features/deep-water/ResearchReportReader.tsx), [ResearchRunBody](../../admin/src/components/features/deep-water/ResearchRunBody.tsx), [ResearchRunCard](../../admin/src/components/features/deep-water/ResearchRunCard.tsx), [ResearchRunOutcome](../../admin/src/components/features/deep-water/ResearchRunOutcome.tsx), [ResearchStages](../../admin/src/components/features/deep-water/ResearchStages.tsx)

**admin/src/components/features/email-addresses**

[EmailAddressWizard](../../admin/src/components/features/email-addresses/EmailAddressWizard.tsx)

**admin/src/components/features/email-signatures**

[AccountSignatureSettings](../../admin/src/components/features/email-signatures/AccountSignatureSettings.tsx), [CompanySignaturePanel](../../admin/src/components/features/email-signatures/CompanySignaturePanel.tsx), [MailComposeSignatureRow](../../admin/src/components/features/email-signatures/MailComposeSignatureRow.tsx), [MailboxSignatureSection](../../admin/src/components/features/email-signatures/MailboxSignatureSection.tsx), [MySignatureDetails](../../admin/src/components/features/email-signatures/MySignatureDetails.tsx), [SignatureDetailsForm](../../admin/src/components/features/email-signatures/SignatureDetailsForm.tsx), [SignatureFieldsManager](../../admin/src/components/features/email-signatures/SignatureFieldsManager.tsx), [SignaturePreview](../../admin/src/components/features/email-signatures/SignaturePreview.tsx), [SignatureTemplateEditor](../../admin/src/components/features/email-signatures/SignatureTemplateEditor.tsx)

**admin/src/components/features/executors**

[ExecutorCodingAgents](../../admin/src/components/features/executors/ExecutorCodingAgents.tsx), [ExecutorDesktopCompanionPanel](../../admin/src/components/features/executors/ExecutorDesktopCompanionPanel.tsx), [ExecutorDraftsDialog](../../admin/src/components/features/executors/ExecutorDraftsDialog.tsx), [ExecutorGrantedSuite](../../admin/src/components/features/executors/ExecutorGrantedSuite.tsx), [ExecutorHostSessionList](../../admin/src/components/features/executors/ExecutorHostSessionList.tsx), [ExecutorLeaseIndicator](../../admin/src/components/features/executors/ExecutorLeaseIndicator.tsx), [ExecutorLocalMcpPanel](../../admin/src/components/features/executors/ExecutorLocalMcpPanel.tsx), [ExecutorMcpServers](../../admin/src/components/features/executors/ExecutorMcpServers.tsx), [ExecutorPairingPendingNotice](../../admin/src/components/features/executors/ExecutorPairingPendingNotice.tsx), [ExecutorPermittedPrograms](../../admin/src/components/features/executors/ExecutorPermittedPrograms.tsx), [ExecutorReachableFolders](../../admin/src/components/features/executors/ExecutorReachableFolders.tsx), [ExecutorReviewDialogs](../../admin/src/components/features/executors/ExecutorReviewDialogs.tsx), [ExecutorReviewedPolicy](../../admin/src/components/features/executors/ExecutorReviewedPolicy.tsx), [ExecutorRunLauncherDialog](../../admin/src/components/features/executors/ExecutorRunLauncherDialog.tsx), [ExecutorSessionSharing](../../admin/src/components/features/executors/ExecutorSessionSharing.tsx), [ExecutorStandingAccessPanel](../../admin/src/components/features/executors/ExecutorStandingAccessPanel.tsx), [ExecutorTerminalScreen](../../admin/src/components/features/executors/ExecutorTerminalScreen.tsx)

**admin/src/components/features/executors/home**

[AddComputer](../../admin/src/components/features/executors/home/AddComputer.tsx), [AddComputerConnectSteps](../../admin/src/components/features/executors/home/AddComputerConnectSteps.tsx), [AddComputerDialog](../../admin/src/components/features/executors/home/AddComputerDialog.tsx), [ComputerAccessControl](../../admin/src/components/features/executors/home/ComputerAccessControl.tsx), [ComputerActivityTab](../../admin/src/components/features/executors/home/ComputerActivityTab.tsx), [ComputerAgentsTab](../../admin/src/components/features/executors/home/ComputerAgentsTab.tsx), [ComputerOverviewTab](../../admin/src/components/features/executors/home/ComputerOverviewTab.tsx), [ComputerPage](../../admin/src/components/features/executors/home/ComputerPage.tsx), [ComputerSessionsTab](../../admin/src/components/features/executors/home/ComputerSessionsTab.tsx), [ComputerSetupGuide](../../admin/src/components/features/executors/home/ComputerSetupGuide.tsx), [ComputerSharingTab](../../admin/src/components/features/executors/home/ComputerSharingTab.tsx), [ComputersHelpRail](../../admin/src/components/features/executors/home/ComputersHelpRail.tsx), [ComputersHome](../../admin/src/components/features/executors/home/ComputersHome.tsx), [ComputersTable](../../admin/src/components/features/executors/home/ComputersTable.tsx), [CopyAddress](../../admin/src/components/features/executors/home/CopyAddress.tsx), [DownloadTiles](../../admin/src/components/features/executors/home/DownloadTiles.tsx), [ExampleScreen](../../admin/src/components/features/executors/home/ExampleScreen.tsx), [InstallTerminal](../../admin/src/components/features/executors/home/InstallTerminal.tsx), [computer-glyphs](../../admin/src/components/features/executors/home/computer-glyphs.tsx)

**admin/src/components/features/google**

[GoogleConnect](../../admin/src/components/features/google/GoogleConnect.tsx), [GoogleProductIcon](../../admin/src/components/features/google/GoogleProductIcon.tsx)

**admin/src/components/features/hubspot-sync**

[SyncConnection](../../admin/src/components/features/hubspot-sync/SyncConnection.tsx), [SyncFieldMapping](../../admin/src/components/features/hubspot-sync/SyncFieldMapping.tsx), [SyncReview](../../admin/src/components/features/hubspot-sync/SyncReview.tsx), [SyncRun](../../admin/src/components/features/hubspot-sync/SyncRun.tsx), [SyncTeamSettings](../../admin/src/components/features/hubspot-sync/SyncTeamSettings.tsx)

**admin/src/components/features/inference-models**

[ModelAgentsDialog](../../admin/src/components/features/inference-models/ModelAgentsDialog.tsx)

**admin/src/components/features/inference-models/home**

[ModelChoicesScreen](../../admin/src/components/features/inference-models/home/ModelChoicesScreen.tsx), [ModelPriceDetails](../../admin/src/components/features/inference-models/home/ModelPriceDetails.tsx), [ModelProfilesScreen](../../admin/src/components/features/inference-models/home/ModelProfilesScreen.tsx), [ModelsHelpRail](../../admin/src/components/features/inference-models/home/ModelsHelpRail.tsx), [ModelsHome](../../admin/src/components/features/inference-models/home/ModelsHome.tsx), [ModelsScopeHome](../../admin/src/components/features/inference-models/home/ModelsScopeHome.tsx), [ProfileEditorDialog](../../admin/src/components/features/inference-models/home/ProfileEditorDialog.tsx)

**admin/src/components/features/kelpie**

[KelpieActivity](../../admin/src/components/features/kelpie/KelpieActivity.tsx), [KelpieDeviceList](../../admin/src/components/features/kelpie/KelpieDeviceList.tsx), [KelpieHome](../../admin/src/components/features/kelpie/KelpieHome.tsx), [KelpiePanel](../../admin/src/components/features/kelpie/KelpiePanel.tsx), [KelpiePicker](../../admin/src/components/features/kelpie/KelpiePicker.tsx), [useKelpieComposer](../../admin/src/components/features/kelpie/useKelpieComposer.tsx)

**admin/src/components/features/knowledge**

[AgentDraftBadge](../../admin/src/components/features/knowledge/AgentDraftBadge.tsx), [ArchiveContents](../../admin/src/components/features/knowledge/ArchiveContents.tsx), [ArchiveContentsDialog](../../admin/src/components/features/knowledge/ArchiveContentsDialog.tsx), [AttachmentsDrawer](../../admin/src/components/features/knowledge/AttachmentsDrawer.tsx), [CreateSpaceDialog](../../admin/src/components/features/knowledge/CreateSpaceDialog.tsx), [DeepWaterResearchView](../../admin/src/components/features/knowledge/DeepWaterResearchView.tsx), [DocumentBody](../../admin/src/components/features/knowledge/DocumentBody.tsx), [FileNodeViewer](../../admin/src/components/features/knowledge/FileNodeViewer.tsx), [FileVersionUploadDialog](../../admin/src/components/features/knowledge/FileVersionUploadDialog.tsx), [FolderSettingsDialog](../../admin/src/components/features/knowledge/FolderSettingsDialog.tsx), [HtmlFileViewer](../../admin/src/components/features/knowledge/HtmlFileViewer.tsx), [KnowledgeDocumentPane](../../admin/src/components/features/knowledge/KnowledgeDocumentPane.tsx), [KnowledgeEditorPane](../../admin/src/components/features/knowledge/KnowledgeEditorPane.tsx), [KnowledgeHistoryDialog](../../admin/src/components/features/knowledge/KnowledgeHistoryDialog.tsx), [KnowledgePane](../../admin/src/components/features/knowledge/KnowledgePane.tsx), [KnowledgeProvider](../../admin/src/components/features/knowledge/KnowledgeProvider.tsx), [KnowledgeWorkspace](../../admin/src/components/features/knowledge/KnowledgeWorkspace.tsx), [MarkdownFileEditorDialog](../../admin/src/components/features/knowledge/MarkdownFileEditorDialog.tsx), [MemberChecklist](../../admin/src/components/features/knowledge/MemberChecklist.tsx), [PageAutosaveEditor](../../admin/src/components/features/knowledge/PageAutosaveEditor.tsx), [PageEditor](../../admin/src/components/features/knowledge/PageEditor.tsx), [PageEditorForm](../../admin/src/components/features/knowledge/PageEditorForm.tsx), [PagePreview](../../admin/src/components/features/knowledge/PagePreview.tsx), [ProductDocumentsView](../../admin/src/components/features/knowledge/ProductDocumentsView.tsx), [PublishedBodySharing](../../admin/src/components/features/knowledge/PublishedBodySharing.tsx), [ReviewPanel](../../admin/src/components/features/knowledge/ReviewPanel.tsx), [RichTextContent](../../admin/src/components/features/knowledge/RichTextContent.tsx), [RichTextEditor](../../admin/src/components/features/knowledge/RichTextEditor.tsx), [SpaceSettingsDialog](../../admin/src/components/features/knowledge/SpaceSettingsDialog.tsx), [StorageUsageMeter](../../admin/src/components/features/knowledge/StorageUsageMeter.tsx), [VersionHistory](../../admin/src/components/features/knowledge/VersionHistory.tsx), [VersionNameDialog](../../admin/src/components/features/knowledge/VersionNameDialog.tsx), [knowledge-icons](../../admin/src/components/features/knowledge/knowledge-icons.tsx)

**admin/src/components/features/knowledge/backlinks**

[BacklinksPanel](../../admin/src/components/features/knowledge/backlinks/BacklinksPanel.tsx)

**admin/src/components/features/knowledge/comments**

[CommentActions](../../admin/src/components/features/knowledge/comments/CommentActions.tsx), [CommentComposer](../../admin/src/components/features/knowledge/comments/CommentComposer.tsx), [CommentThread](../../admin/src/components/features/knowledge/comments/CommentThread.tsx), [CommentsSection](../../admin/src/components/features/knowledge/comments/CommentsSection.tsx)

**admin/src/components/features/knowledge/finder**

[AccessReadoutDialog](../../admin/src/components/features/knowledge/finder/AccessReadoutDialog.tsx), [DocumentReviewBadge](../../admin/src/components/features/knowledge/finder/DocumentReviewBadge.tsx), [DocumentsFinder](../../admin/src/components/features/knowledge/finder/DocumentsFinder.tsx), [FinderAgentsBrowserColumn](../../admin/src/components/features/knowledge/finder/FinderAgentsBrowserColumn.tsx), [FinderAgentsColumn](../../admin/src/components/features/knowledge/finder/FinderAgentsColumn.tsx), [FinderContextMenus](../../admin/src/components/features/knowledge/finder/FinderContextMenus.tsx), [FinderDocumentTrigger](../../admin/src/components/features/knowledge/finder/FinderDocumentTrigger.tsx), [FinderFolderColumn](../../admin/src/components/features/knowledge/finder/FinderFolderColumn.tsx), [FinderListView](../../admin/src/components/features/knowledge/finder/FinderListView.tsx), [FinderRootBrowserColumn](../../admin/src/components/features/knowledge/finder/FinderRootBrowserColumn.tsx), [FinderRootColumn](../../admin/src/components/features/knowledge/finder/FinderRootColumn.tsx), [FinderRow](../../admin/src/components/features/knowledge/finder/FinderRow.tsx), [FinderScopeReadState](../../admin/src/components/features/knowledge/finder/FinderScopeReadState.tsx), [FinderStatusBar](../../admin/src/components/features/knowledge/finder/FinderStatusBar.tsx), [FinderTreeDetail](../../admin/src/components/features/knowledge/finder/FinderTreeDetail.tsx), [FinderTreePane](../../admin/src/components/features/knowledge/finder/FinderTreePane.tsx), [FinderTreeSidebar](../../admin/src/components/features/knowledge/finder/FinderTreeSidebar.tsx), [FinderTreeVirtualDetail](../../admin/src/components/features/knowledge/finder/FinderTreeVirtualDetail.tsx), [FinderVirtualColumn](../../admin/src/components/features/knowledge/finder/FinderVirtualColumn.tsx), [FinderVirtualPane](../../admin/src/components/features/knowledge/finder/FinderVirtualPane.tsx), [GetInfoDialog](../../admin/src/components/features/knowledge/finder/GetInfoDialog.tsx), [MoveToDialog](../../admin/src/components/features/knowledge/finder/MoveToDialog.tsx), [NewFolderRow](../../admin/src/components/features/knowledge/finder/NewFolderRow.tsx), [ProjectDocumentsMenuPublisher](../../admin/src/components/features/knowledge/finder/ProjectDocumentsMenuPublisher.tsx), [RenameRow](../../admin/src/components/features/knowledge/finder/RenameRow.tsx), [ShareDialog](../../admin/src/components/features/knowledge/finder/ShareDialog.tsx), [TransferProgressRow](../../admin/src/components/features/knowledge/finder/TransferProgressRow.tsx), [TransferPrompt](../../admin/src/components/features/knowledge/finder/TransferPrompt.tsx), [UploadQueue](../../admin/src/components/features/knowledge/finder/UploadQueue.tsx), [buildDocumentsTreeModel](../../admin/src/components/features/knowledge/finder/buildDocumentsTreeModel.tsx), [useFinderPageOpening](../../admin/src/components/features/knowledge/finder/useFinderPageOpening.tsx), [useFinderSpreadsheets](../../admin/src/components/features/knowledge/finder/useFinderSpreadsheets.tsx), [useFinderTransfers](../../admin/src/components/features/knowledge/finder/useFinderTransfers.tsx)

**admin/src/components/features/knowledge/notes**

[PageNotesLayer](../../admin/src/components/features/knowledge/notes/PageNotesLayer.tsx)

**admin/src/components/features/knowledge/spreadsheet**

[FilterChipsBar](../../admin/src/components/features/knowledge/spreadsheet/FilterChipsBar.tsx), [FilterHeaderButtons](../../admin/src/components/features/knowledge/spreadsheet/FilterHeaderButtons.tsx), [FilterPopover](../../admin/src/components/features/knowledge/spreadsheet/FilterPopover.tsx), [FindReplacePopover](../../admin/src/components/features/knowledge/spreadsheet/FindReplacePopover.tsx), [PresenceStrip](../../admin/src/components/features/knowledge/spreadsheet/PresenceStrip.tsx), [SpreadsheetActionBar](../../admin/src/components/features/knowledge/spreadsheet/SpreadsheetActionBar.tsx), [SpreadsheetCreateDialog](../../admin/src/components/features/knowledge/spreadsheet/SpreadsheetCreateDialog.tsx), [SpreadsheetExportDialog](../../admin/src/components/features/knowledge/spreadsheet/SpreadsheetExportDialog.tsx), [SpreadsheetHistoryPanel](../../admin/src/components/features/knowledge/spreadsheet/SpreadsheetHistoryPanel.tsx), [SpreadsheetImportDialog](../../admin/src/components/features/knowledge/spreadsheet/SpreadsheetImportDialog.tsx), [SpreadsheetPane](../../admin/src/components/features/knowledge/spreadsheet/SpreadsheetPane.tsx), [SpreadsheetSortDialog](../../admin/src/components/features/knowledge/spreadsheet/SpreadsheetSortDialog.tsx), [SpreadsheetVersionSavedNotice](../../admin/src/components/features/knowledge/spreadsheet/SpreadsheetVersionSavedNotice.tsx), [WorkbookHost](../../admin/src/components/features/knowledge/spreadsheet/WorkbookHost.tsx)

**admin/src/components/features/knowledge/spreadsheet/live**

[LiveSpreadsheetPane](../../admin/src/components/features/knowledge/spreadsheet/live/LiveSpreadsheetPane.tsx), [PresenceOverlay](../../admin/src/components/features/knowledge/spreadsheet/live/PresenceOverlay.tsx), [SpreadsheetConflictNotice](../../admin/src/components/features/knowledge/spreadsheet/live/SpreadsheetConflictNotice.tsx)

**admin/src/components/features/knowledge/widget-embed**

[WidgetEmbedView](../../admin/src/components/features/knowledge/widget-embed/WidgetEmbedView.tsx)

**admin/src/components/features/knowledge/wikilink**

[WikilinkCreateConfirm](../../admin/src/components/features/knowledge/wikilink/WikilinkCreateConfirm.tsx), [WikilinkSuggestionMenu](../../admin/src/components/features/knowledge/wikilink/WikilinkSuggestionMenu.tsx)

**admin/src/components/features/local-inference**

[AgentPersonalPlanUsage](../../admin/src/components/features/local-inference/AgentPersonalPlanUsage.tsx), [LocalInferenceEnablement](../../admin/src/components/features/local-inference/LocalInferenceEnablement.tsx), [LocalInferenceHostStatus](../../admin/src/components/features/local-inference/LocalInferenceHostStatus.tsx), [LocalModelNotice](../../admin/src/components/features/local-inference/LocalModelNotice.tsx), [LocalOllamaSection](../../admin/src/components/features/local-inference/LocalOllamaSection.tsx), [PersonalChatgptSection](../../admin/src/components/features/local-inference/PersonalChatgptSection.tsx), [PersonalPlanUsage](../../admin/src/components/features/local-inference/PersonalPlanUsage.tsx)

**admin/src/components/features/mailbox**

[EmailHtmlFrame](../../admin/src/components/features/mailbox/EmailHtmlFrame.tsx), [EmailMessageAttachments](../../admin/src/components/features/mailbox/EmailMessageAttachments.tsx), [EmailMessageBody](../../admin/src/components/features/mailbox/EmailMessageBody.tsx), [MailConversation](../../admin/src/components/features/mailbox/MailConversation.tsx), [MailProviderMark](../../admin/src/components/features/mailbox/MailProviderMark.tsx), [MailboxWorkspace](../../admin/src/components/features/mailbox/MailboxWorkspace.tsx)

**admin/src/components/features/mailbox-connections**

[MailboxAccountControls](../../admin/src/components/features/mailbox-connections/MailboxAccountControls.tsx), [MailboxAddressStart](../../admin/src/components/features/mailbox-connections/MailboxAddressStart.tsx), [MailboxConnectionForm](../../admin/src/components/features/mailbox-connections/MailboxConnectionForm.tsx), [MailboxConnectionIdentityFields](../../admin/src/components/features/mailbox-connections/MailboxConnectionIdentityFields.tsx), [MailboxDiscoveryResolution](../../admin/src/components/features/mailbox-connections/MailboxDiscoveryResolution.tsx), [MailboxLegStep](../../admin/src/components/features/mailbox-connections/MailboxLegStep.tsx), [MailboxManualSettings](../../admin/src/components/features/mailbox-connections/MailboxManualSettings.tsx), [MailboxServerStep](../../admin/src/components/features/mailbox-connections/MailboxServerStep.tsx), [MailboxTechnicalDetails](../../admin/src/components/features/mailbox-connections/MailboxTechnicalDetails.tsx), [PrivateMailboxTransfer](../../admin/src/components/features/mailbox-connections/PrivateMailboxTransfer.tsx)

**admin/src/components/features/members**

[PersonAgents](../../admin/src/components/features/members/PersonAgents.tsx)

**admin/src/components/features/memory**

[MemoryConnectionPanel](../../admin/src/components/features/memory/MemoryConnectionPanel.tsx)

**admin/src/components/features/model-tiers**

[AgentModelChip](../../admin/src/components/features/model-tiers/AgentModelChip.tsx), [CostMeter](../../admin/src/components/features/model-tiers/CostMeter.tsx), [InstallationModelLevels](../../admin/src/components/features/model-tiers/InstallationModelLevels.tsx), [ModelTierLabel](../../admin/src/components/features/model-tiers/ModelTierLabel.tsx), [ModelTierLadder](../../admin/src/components/features/model-tiers/ModelTierLadder.tsx)

**admin/src/components/features/overview**

[OverviewList](../../admin/src/components/features/overview/OverviewList.tsx)

**admin/src/components/features/paired-agents**

[AuthorizationTeamsProgress](../../admin/src/components/features/paired-agents/AuthorizationTeamsProgress.tsx), [AuthorizeProgramDialog](../../admin/src/components/features/paired-agents/AuthorizeProgramDialog.tsx), [AuthorizeProgramTeams](../../admin/src/components/features/paired-agents/AuthorizeProgramTeams.tsx), [ConnectAiApps](../../admin/src/components/features/paired-agents/ConnectAiApps.tsx), [PairAgentDialog](../../admin/src/components/features/paired-agents/PairAgentDialog.tsx), [PairedAgentDetail](../../admin/src/components/features/paired-agents/PairedAgentDetail.tsx), [PairedAgentsTable](../../admin/src/components/features/paired-agents/PairedAgentsTable.tsx), [PairingDecision](../../admin/src/components/features/paired-agents/PairingDecision.tsx), [ProgramsSignedInAsYou](../../admin/src/components/features/paired-agents/ProgramsSignedInAsYou.tsx)

**admin/src/components/features/people**

[LocalAddMemberDialog](../../admin/src/components/features/people/LocalAddMemberDialog.tsx), [LocalAddToTeamDialog](../../admin/src/components/features/people/LocalAddToTeamDialog.tsx), [LocalPersonRow](../../admin/src/components/features/people/LocalPersonRow.tsx), [OwnershipTransferDialog](../../admin/src/components/features/people/OwnershipTransferDialog.tsx)

**admin/src/components/features/platform-skills**

[PublishedSkillReader](../../admin/src/components/features/platform-skills/PublishedSkillReader.tsx), [SkillCatalogue](../../admin/src/components/features/platform-skills/SkillCatalogue.tsx), [SkillCategoriesDialog](../../admin/src/components/features/platform-skills/SkillCategoriesDialog.tsx), [SkillClassification](../../admin/src/components/features/platform-skills/SkillClassification.tsx), [SkillDetailsDialog](../../admin/src/components/features/platform-skills/SkillDetailsDialog.tsx), [SkillHistoryDialog](../../admin/src/components/features/platform-skills/SkillHistoryDialog.tsx), [SkillImportDialog](../../admin/src/components/features/platform-skills/SkillImportDialog.tsx)

**admin/src/components/features/projects**

[DashboardSectionCard](../../admin/src/components/features/projects/DashboardSectionCard.tsx), [ProjectDashboard](../../admin/src/components/features/projects/ProjectDashboard.tsx), [ProjectDocumentsSection](../../admin/src/components/features/projects/ProjectDocumentsSection.tsx), [ProjectNavigationTiles](../../admin/src/components/features/projects/ProjectNavigationTiles.tsx), [ProjectPageHeader](../../admin/src/components/features/projects/ProjectPageHeader.tsx), [ProjectWorkSection](../../admin/src/components/features/projects/ProjectWorkSection.tsx)

**admin/src/components/features/projects/kanban**

[BoardAssigneeFilter](../../admin/src/components/features/projects/kanban/BoardAssigneeFilter.tsx), [BoardCreateDialog](../../admin/src/components/features/projects/kanban/BoardCreateDialog.tsx), [BoardIcon](../../admin/src/components/features/projects/kanban/BoardIcon.tsx), [BoardIconField](../../admin/src/components/features/projects/kanban/BoardIconField.tsx), [BoardListView](../../admin/src/components/features/projects/kanban/BoardListView.tsx), [BoardSwitcher](../../admin/src/components/features/projects/kanban/BoardSwitcher.tsx), [CreateTicketDialog](../../admin/src/components/features/projects/kanban/CreateTicketDialog.tsx), [ExternalKeyPill](../../admin/src/components/features/projects/kanban/ExternalKeyPill.tsx), [KanbanBoard](../../admin/src/components/features/projects/kanban/KanbanBoard.tsx), [KanbanCard](../../admin/src/components/features/projects/kanban/KanbanCard.tsx), [KanbanColumn](../../admin/src/components/features/projects/kanban/KanbanColumn.tsx), [KanbanDragHandle](../../admin/src/components/features/projects/kanban/KanbanDragHandle.tsx), [KanbanDragPreview](../../admin/src/components/features/projects/kanban/KanbanDragPreview.tsx), [KanbanEpicGroup](../../admin/src/components/features/projects/kanban/KanbanEpicGroup.tsx), [KanbanRootDropIndicator](../../admin/src/components/features/projects/kanban/KanbanRootDropIndicator.tsx), [NewTaskButton](../../admin/src/components/features/projects/kanban/NewTaskButton.tsx), [RemotePersonPill](../../admin/src/components/features/projects/kanban/RemotePersonPill.tsx), [RemoveAttachmentDialog](../../admin/src/components/features/projects/kanban/RemoveAttachmentDialog.tsx), [TaskAttachmentsSection](../../admin/src/components/features/projects/kanban/TaskAttachmentsSection.tsx), [TaskChecklistStep](../../admin/src/components/features/projects/kanban/TaskChecklistStep.tsx), [TaskChecklistTab](../../admin/src/components/features/projects/kanban/TaskChecklistTab.tsx), [TaskCommentComposer](../../admin/src/components/features/projects/kanban/TaskCommentComposer.tsx), [TaskCommentInput](../../admin/src/components/features/projects/kanban/TaskCommentInput.tsx), [TaskCommentRow](../../admin/src/components/features/projects/kanban/TaskCommentRow.tsx), [TaskCommentsSection](../../admin/src/components/features/projects/kanban/TaskCommentsSection.tsx), [TaskDescriptionField](../../admin/src/components/features/projects/kanban/TaskDescriptionField.tsx), [TaskDestinationFields](../../admin/src/components/features/projects/kanban/TaskDestinationFields.tsx), [TaskDialog](../../admin/src/components/features/projects/kanban/TaskDialog.tsx), [TaskDialogActions](../../admin/src/components/features/projects/kanban/TaskDialogActions.tsx), [TaskDialogMeta](../../admin/src/components/features/projects/kanban/TaskDialogMeta.tsx), [TaskDocuments](../../admin/src/components/features/projects/kanban/TaskDocuments.tsx), [TaskEpicChildrenSection](../../admin/src/components/features/projects/kanban/TaskEpicChildrenSection.tsx), [TaskEpicField](../../admin/src/components/features/projects/kanban/TaskEpicField.tsx), [TaskFieldChips](../../admin/src/components/features/projects/kanban/TaskFieldChips.tsx), [TaskFieldControl](../../admin/src/components/features/projects/kanban/TaskFieldControl.tsx), [TaskFieldsSection](../../admin/src/components/features/projects/kanban/TaskFieldsSection.tsx), [TaskLabelsField](../../admin/src/components/features/projects/kanban/TaskLabelsField.tsx), [TaskPlacementField](../../admin/src/components/features/projects/kanban/TaskPlacementField.tsx), [TaskPriorityField](../../admin/src/components/features/projects/kanban/TaskPriorityField.tsx), [TaskTypeField](../../admin/src/components/features/projects/kanban/TaskTypeField.tsx), [TaskTypeMenu](../../admin/src/components/features/projects/kanban/TaskTypeMenu.tsx), [TicketSearchPicker](../../admin/src/components/features/projects/kanban/TicketSearchPicker.tsx), [board-epics](../../admin/src/components/features/projects/kanban/board-epics.tsx), [ticket-meta](../../admin/src/components/features/projects/kanban/ticket-meta.tsx)

**admin/src/components/features/search**

[HighlightedText](../../admin/src/components/features/search/HighlightedText.tsx), [SearchModeToggle](../../admin/src/components/features/search/SearchModeToggle.tsx), [SearchResultMarker](../../admin/src/components/features/search/SearchResultMarker.tsx)

**admin/src/components/features/settings**

[ActiveSessionsTable](../../admin/src/components/features/settings/ActiveSessionsTable.tsx), [AdminScopeNotice](../../admin/src/components/features/settings/AdminScopeNotice.tsx), [AutomaticMembershipDnsPanel](../../admin/src/components/features/settings/AutomaticMembershipDnsPanel.tsx), [AutomaticMembershipDomainRow](../../admin/src/components/features/settings/AutomaticMembershipDomainRow.tsx), [AutomaticMembershipReconcileStatus](../../admin/src/components/features/settings/AutomaticMembershipReconcileStatus.tsx), [AutomaticMembershipRulesPanel](../../admin/src/components/features/settings/AutomaticMembershipRulesPanel.tsx), [AutomaticMembershipTeamPicker](../../admin/src/components/features/settings/AutomaticMembershipTeamPicker.tsx), [AvatarPanel](../../admin/src/components/features/settings/AvatarPanel.tsx), [CreateSecretDialog](../../admin/src/components/features/settings/CreateSecretDialog.tsx), [MemberDetailsDialog](../../admin/src/components/features/settings/MemberDetailsDialog.tsx), [MemberInvitationDetailsDialog](../../admin/src/components/features/settings/MemberInvitationDetailsDialog.tsx), [MemberInvitationDialog](../../admin/src/components/features/settings/MemberInvitationDialog.tsx), [MembersRosterPanel](../../admin/src/components/features/settings/MembersRosterPanel.tsx), [ScopedSettingGate](../../admin/src/components/features/settings/ScopedSettingGate.tsx), [SecretMetadataTable](../../admin/src/components/features/settings/SecretMetadataTable.tsx), [UploadThemeDialog](../../admin/src/components/features/settings/UploadThemeDialog.tsx), [useAdminScope](../../admin/src/components/features/settings/useAdminScope.tsx)

**admin/src/components/features/sms**

[ApplicationCancellation](../../admin/src/components/features/sms/ApplicationCancellation.tsx), [ApplicationDocument](../../admin/src/components/features/sms/ApplicationDocument.tsx), [ApplicationRequirements](../../admin/src/components/features/sms/ApplicationRequirements.tsx), [ApplicationStep](../../admin/src/components/features/sms/ApplicationStep.tsx), [ApplicationSummary](../../admin/src/components/features/sms/ApplicationSummary.tsx), [BusinessAddress](../../admin/src/components/features/sms/BusinessAddress.tsx), [IdentityVerification](../../admin/src/components/features/sms/IdentityVerification.tsx), [NumberBusinessChoice](../../admin/src/components/features/sms/NumberBusinessChoice.tsx), [NumberCalls](../../admin/src/components/features/sms/NumberCalls.tsx), [NumberChoice](../../admin/src/components/features/sms/NumberChoice.tsx), [NumberDestination](../../admin/src/components/features/sms/NumberDestination.tsx), [NumberOwner](../../admin/src/components/features/sms/NumberOwner.tsx), [NumberPayment](../../admin/src/components/features/sms/NumberPayment.tsx), [NumberPayments](../../admin/src/components/features/sms/NumberPayments.tsx), [NumberPrices](../../admin/src/components/features/sms/NumberPrices.tsx), [NumberPurchase](../../admin/src/components/features/sms/NumberPurchase.tsx), [NumberScopePill](../../admin/src/components/features/sms/NumberScopePill.tsx), [NumberSettings](../../admin/src/components/features/sms/NumberSettings.tsx), [NumberSetup](../../admin/src/components/features/sms/NumberSetup.tsx), [NumberWizard](../../admin/src/components/features/sms/NumberWizard.tsx), [RequirementField](../../admin/src/components/features/sms/RequirementField.tsx), [SmsAvailability](../../admin/src/components/features/sms/SmsAvailability.tsx), [SmsOperation](../../admin/src/components/features/sms/SmsOperation.tsx), [SmsPage](../../admin/src/components/features/sms/SmsPage.tsx), [TeamNumberPrepaid](../../admin/src/components/features/sms/TeamNumberPrepaid.tsx), [TeamNumbers](../../admin/src/components/features/sms/TeamNumbers.tsx), [WizardActions](../../admin/src/components/features/sms/WizardActions.tsx)

**admin/src/components/features/task-sets**

[TaskSetDocumentPicker](../../admin/src/components/features/task-sets/TaskSetDocumentPicker.tsx), [TaskSetForm](../../admin/src/components/features/task-sets/TaskSetForm.tsx), [TaskSetItemDetail](../../admin/src/components/features/task-sets/TaskSetItemDetail.tsx), [TaskSetItemEditor](../../admin/src/components/features/task-sets/TaskSetItemEditor.tsx), [TaskSetOutputFields](../../admin/src/components/features/task-sets/TaskSetOutputFields.tsx), [TaskSetSourceFields](../../admin/src/components/features/task-sets/TaskSetSourceFields.tsx), [presentation](../../admin/src/components/features/task-sets/presentation.tsx)

**admin/src/components/features/ticket-work**

[ColumnStartsWork](../../admin/src/components/features/ticket-work/ColumnStartsWork.tsx), [TicketGoalControls](../../admin/src/components/features/ticket-work/TicketGoalControls.tsx), [TicketWorkCardDot](../../admin/src/components/features/ticket-work/TicketWorkCardDot.tsx), [TicketWorkChip](../../admin/src/components/features/ticket-work/TicketWorkChip.tsx), [TicketWorkEventRow](../../admin/src/components/features/ticket-work/TicketWorkEventRow.tsx), [WorkThreadReadOnlyNotice](../../admin/src/components/features/ticket-work/WorkThreadReadOnlyNotice.tsx)

**admin/src/components/features/tool-feedback**

[ToolFeedbackView](../../admin/src/components/features/tool-feedback/ToolFeedbackView.tsx)

**admin/src/components/features/triggers**

[ClientsEmailTriggerSourceRow](../../admin/src/components/features/triggers/ClientsEmailTriggerSourceRow.tsx), [DocumentTriggerFields](../../admin/src/components/features/triggers/DocumentTriggerFields.tsx), [EmailInboxAnswerLine](../../admin/src/components/features/triggers/EmailInboxAnswerLine.tsx), [EmailReplyDurationSelect](../../admin/src/components/features/triggers/EmailReplyDurationSelect.tsx), [EmailTriggerFields](../../admin/src/components/features/triggers/EmailTriggerFields.tsx), [EmailTriggerPresentation](../../admin/src/components/features/triggers/EmailTriggerPresentation.tsx), [EmailTriggerReplyConsentSection](../../admin/src/components/features/triggers/EmailTriggerReplyConsentSection.tsx), [EventTriggerFields](../../admin/src/components/features/triggers/EventTriggerFields.tsx), [IntervalTriggerFields](../../admin/src/components/features/triggers/IntervalTriggerFields.tsx), [PersonalAutomationPermission](../../admin/src/components/features/triggers/PersonalAutomationPermission.tsx), [ScheduledTriggerFields](../../admin/src/components/features/triggers/ScheduledTriggerFields.tsx), [TicketTriggerFields](../../admin/src/components/features/triggers/TicketTriggerFields.tsx), [TriggerDeliveryTable](../../admin/src/components/features/triggers/TriggerDeliveryTable.tsx), [TriggerDetail](../../admin/src/components/features/triggers/TriggerDetail.tsx), [TriggerEditorDialog](../../admin/src/components/features/triggers/TriggerEditorDialog.tsx), [TriggerEditorFooter](../../admin/src/components/features/triggers/TriggerEditorFooter.tsx), [TriggerFieldParts](../../admin/src/components/features/triggers/TriggerFieldParts.tsx), [TriggerMetaFields](../../admin/src/components/features/triggers/TriggerMetaFields.tsx), [TriggerRunState](../../admin/src/components/features/triggers/TriggerRunState.tsx), [TriggerTypePicker](../../admin/src/components/features/triggers/TriggerTypePicker.tsx), [TriggersTable](../../admin/src/components/features/triggers/TriggersTable.tsx), [WebhookTriggerFields](../../admin/src/components/features/triggers/WebhookTriggerFields.tsx)

**admin/src/components/features/triggers/internal-event-forms**

[InternalEventInstructionsField](../../admin/src/components/features/triggers/internal-event-forms/InternalEventInstructionsField.tsx), [NewsletterActivityForm](../../admin/src/components/features/triggers/internal-event-forms/NewsletterActivityForm.tsx), [SocialPageCommentForm](../../admin/src/components/features/triggers/internal-event-forms/SocialPageCommentForm.tsx)

**admin/src/components/features/usage**

[BudgetsSection](../../admin/src/components/features/usage/BudgetsSection.tsx), [CreditBudgetsSection](../../admin/src/components/features/usage/CreditBudgetsSection.tsx), [LocalUsageSection](../../admin/src/components/features/usage/LocalUsageSection.tsx), [PricingDialog](../../admin/src/components/features/usage/PricingDialog.tsx), [RunTimingSection](../../admin/src/components/features/usage/RunTimingSection.tsx), [StorageQuotasSection](../../admin/src/components/features/usage/StorageQuotasSection.tsx), [TelemetrySections](../../admin/src/components/features/usage/TelemetrySections.tsx)

**admin/src/components/features/voice**

[TeamCallUsage](../../admin/src/components/features/voice/TeamCallUsage.tsx), [TelephoneCallHistory](../../admin/src/components/features/voice/TelephoneCallHistory.tsx)

**admin/src/components/features/workflow-designer**

[WorkflowCanvas](../../admin/src/components/features/workflow-designer/WorkflowCanvas.tsx), [WorkflowCanvasControls](../../admin/src/components/features/workflow-designer/WorkflowCanvasControls.tsx), [WorkflowCanvasEmptyState](../../admin/src/components/features/workflow-designer/WorkflowCanvasEmptyState.tsx), [WorkflowCanvasNode](../../admin/src/components/features/workflow-designer/WorkflowCanvasNode.tsx), [WorkflowClassifierFields](../../admin/src/components/features/workflow-designer/WorkflowClassifierFields.tsx), [WorkflowClassifierPorts](../../admin/src/components/features/workflow-designer/WorkflowClassifierPorts.tsx), [WorkflowDesignerHeader](../../admin/src/components/features/workflow-designer/WorkflowDesignerHeader.tsx), [WorkflowNodeConfigFields](../../admin/src/components/features/workflow-designer/WorkflowNodeConfigFields.tsx), [WorkflowNodeInspector](../../admin/src/components/features/workflow-designer/WorkflowNodeInspector.tsx), [WorkflowSamplePicker](../../admin/src/components/features/workflow-designer/WorkflowSamplePicker.tsx), [WorkflowStepPalette](../../admin/src/components/features/workflow-designer/WorkflowStepPalette.tsx)

**admin/src/components/features/workflow-tools**

[ExplicitToolAgentAccessPanel](../../admin/src/components/features/workflow-tools/ExplicitToolAgentAccessPanel.tsx), [ToolDetailSection](../../admin/src/components/features/workflow-tools/ToolDetailSection.tsx), [ToolFilterBar](../../admin/src/components/features/workflow-tools/ToolFilterBar.tsx), [ToolListRow](../../admin/src/components/features/workflow-tools/ToolListRow.tsx), [ToolReviewActions](../../admin/src/components/features/workflow-tools/ToolReviewActions.tsx), [ToolReviewBar](../../admin/src/components/features/workflow-tools/ToolReviewBar.tsx), [ToolsTable](../../admin/src/components/features/workflow-tools/ToolsTable.tsx)

**admin/src/components/features/workflows**

[WorkflowFailedRunsColumn](../../admin/src/components/features/workflows/WorkflowFailedRunsColumn.tsx), [WorkflowImportButton](../../admin/src/components/features/workflows/WorkflowImportButton.tsx), [WorkflowInstallationDetail](../../admin/src/components/features/workflows/WorkflowInstallationDetail.tsx), [WorkflowRunDetail](../../admin/src/components/features/workflows/WorkflowRunDetail.tsx), [WorkflowTemplateDetail](../../admin/src/components/features/workflows/WorkflowTemplateDetail.tsx), [WorkflowTemplatePreviewCanvas](../../admin/src/components/features/workflows/WorkflowTemplatePreviewCanvas.tsx), [WorkflowsListColumn](../../admin/src/components/features/workflows/WorkflowsListColumn.tsx), [presentation](../../admin/src/components/features/workflows/presentation.tsx)

**admin/src/components/overlays**

[CardViewport](../../admin/src/components/overlays/CardViewport.tsx), [ContextMenu](../../admin/src/components/overlays/ContextMenu.tsx), [ExternalAuthNotice](../../admin/src/components/overlays/ExternalAuthNotice.tsx), [OverlayCard](../../admin/src/components/overlays/OverlayCard.tsx), [OverlayPortal](../../admin/src/components/overlays/OverlayPortal.tsx), [Popover](../../admin/src/components/overlays/Popover.tsx), [Sheet](../../admin/src/components/overlays/Sheet.tsx)

**admin/src/components/primitives**

[Avatar](../../admin/src/components/primitives/Avatar.tsx), [Checkbox](../../admin/src/components/primitives/Checkbox.tsx), [CodeInput](../../admin/src/components/primitives/CodeInput.tsx), [ColumnResizeHandle](../../admin/src/components/primitives/ColumnResizeHandle.tsx), [FieldLabel](../../admin/src/components/primitives/FieldLabel.tsx), [HoverHint](../../admin/src/components/primitives/HoverHint.tsx), [IdentityTile](../../admin/src/components/primitives/IdentityTile.tsx), [LabelPill](../../admin/src/components/primitives/LabelPill.tsx), [Notice](../../admin/src/components/primitives/Notice.tsx), [Pill](../../admin/src/components/primitives/Pill.tsx), [PresenceBadge](../../admin/src/components/primitives/PresenceBadge.tsx), [SectionLabel](../../admin/src/components/primitives/SectionLabel.tsx), [Skeleton](../../admin/src/components/primitives/Skeleton.tsx), [Switch](../../admin/src/components/primitives/Switch.tsx), [TabBar](../../admin/src/components/primitives/TabBar.tsx), [ThemeLogo](../../admin/src/components/primitives/ThemeLogo.tsx), [UnreadBadge](../../admin/src/components/primitives/UnreadBadge.tsx), [UserStatusEmoji](../../admin/src/components/primitives/UserStatusEmoji.tsx), [VirtualTranscript](../../admin/src/components/primitives/VirtualTranscript.tsx)

**admin/src/components/primitives/icons**

[Icon](../../admin/src/components/primitives/icons/Icon.tsx)

**admin/src/components/shared**

[ActionToolbar](../../admin/src/components/shared/ActionToolbar.tsx), [ActorName](../../admin/src/components/shared/ActorName.tsx), [AdminContentFrame](../../admin/src/components/shared/AdminContentFrame.tsx), [AgentAvatar](../../admin/src/components/shared/AgentAvatar.tsx), [AgentRow](../../admin/src/components/shared/AgentRow.tsx), [AgentStatusDot](../../admin/src/components/shared/AgentStatusDot.tsx), [AgentVisibilityPill](../../admin/src/components/shared/AgentVisibilityPill.tsx), [AlertRow](../../admin/src/components/shared/AlertRow.tsx), [AssigneePicker](../../admin/src/components/shared/AssigneePicker.tsx), [AttachmentFileButton](../../admin/src/components/shared/AttachmentFileButton.tsx), [AttachmentSaveToDocs](../../admin/src/components/shared/AttachmentSaveToDocs.tsx), [AttachmentViewer](../../admin/src/components/shared/AttachmentViewer.tsx), [AuthedAttachmentImage](../../admin/src/components/shared/AuthedAttachmentImage.tsx), [AvatarBadges](../../admin/src/components/shared/AvatarBadges.tsx), [AvatarUploadPanel](../../admin/src/components/shared/AvatarUploadPanel.tsx), [CallBanner](../../admin/src/components/shared/CallBanner.tsx), [Card](../../admin/src/components/shared/Card.tsx), [CatalogContentCheckDetails](../../admin/src/components/shared/CatalogContentCheckDetails.tsx), [ChannelDecisionPolicyEditor](../../admin/src/components/shared/ChannelDecisionPolicyEditor.tsx), [ChannelDecisionQuestionEditor](../../admin/src/components/shared/ChannelDecisionQuestionEditor.tsx), [ChoiceGroup](../../admin/src/components/shared/ChoiceGroup.tsx), [CircleImageCropper](../../admin/src/components/shared/CircleImageCropper.tsx), [ColorSwatchPicker](../../admin/src/components/shared/ColorSwatchPicker.tsx), [ColourField](../../admin/src/components/shared/ColourField.tsx), [ColumnEdgeResizer](../../admin/src/components/shared/ColumnEdgeResizer.tsx), [ComposerShell](../../admin/src/components/shared/ComposerShell.tsx), [ConfirmDialog](../../admin/src/components/shared/ConfirmDialog.tsx), [CopyField](../../admin/src/components/shared/CopyField.tsx), [CreateChannelDialog](../../admin/src/components/shared/CreateChannelDialog.tsx), [CreateProjectDialog](../../admin/src/components/shared/CreateProjectDialog.tsx), [DataTable](../../admin/src/components/shared/DataTable.tsx), [DelegatedTicketIdentity](../../admin/src/components/shared/DelegatedTicketIdentity.tsx), [Dialog](../../admin/src/components/shared/Dialog.tsx), [Disclosure](../../admin/src/components/shared/Disclosure.tsx), [DropZoneOverlay](../../admin/src/components/shared/DropZoneOverlay.tsx), [EmojiField](../../admin/src/components/shared/EmojiField.tsx), [EmojiPickerPanel](../../admin/src/components/shared/EmojiPickerPanel.tsx), [EmojiReactionButton](../../admin/src/components/shared/EmojiReactionButton.tsx), [EmptyState](../../admin/src/components/shared/EmptyState.tsx), [ExpandableTable](../../admin/src/components/shared/ExpandableTable.tsx), [FocusModeButton](../../admin/src/components/shared/FocusModeButton.tsx), [FormActions](../../admin/src/components/shared/FormActions.tsx), [FormControls](../../admin/src/components/shared/FormControls.tsx), [FormField](../../admin/src/components/shared/FormField.tsx), [FormFieldError](../../admin/src/components/shared/FormFieldError.tsx), [HelpRail](../../admin/src/components/shared/HelpRail.tsx), [IdentitySelect](../../admin/src/components/shared/IdentitySelect.tsx), [IncomingCallDialog](../../admin/src/components/shared/IncomingCallDialog.tsx), [KeyValueList](../../admin/src/components/shared/KeyValueList.tsx), [KnowledgeFolderPicker](../../admin/src/components/shared/KnowledgeFolderPicker.tsx), [ListToolbar](../../admin/src/components/shared/ListToolbar.tsx), [LoginSessionImportButton](../../admin/src/components/shared/LoginSessionImportButton.tsx), [MentionEntityAvatar](../../admin/src/components/shared/MentionEntityAvatar.tsx), [MentionInput](../../admin/src/components/shared/MentionInput.tsx), [MentionSuggestionList](../../admin/src/components/shared/MentionSuggestionList.tsx), [MessageAttachments](../../admin/src/components/shared/MessageAttachments.tsx), [MiddleTruncate](../../admin/src/components/shared/MiddleTruncate.tsx), [OrganizationAdminGate](../../admin/src/components/shared/OrganizationAdminGate.tsx), [OrganizationWideMarker](../../admin/src/components/shared/OrganizationWideMarker.tsx), [OversizePasteDialog](../../admin/src/components/shared/OversizePasteDialog.tsx), [PageBody](../../admin/src/components/shared/PageBody.tsx), [PageHeaderActionMenu](../../admin/src/components/shared/PageHeaderActionMenu.tsx), [PageHeaderMenu](../../admin/src/components/shared/PageHeaderMenu.tsx), [PaginationFooter](../../admin/src/components/shared/PaginationFooter.tsx), [PdfPreview](../../admin/src/components/shared/PdfPreview.tsx), [PersonPicker](../../admin/src/components/shared/PersonPicker.tsx), [ProjectAvatar](../../admin/src/components/shared/ProjectAvatar.tsx), [QueryState](../../admin/src/components/shared/QueryState.tsx), [RecipientBar](../../admin/src/components/shared/RecipientBar.tsx), [RenameableTitle](../../admin/src/components/shared/RenameableTitle.tsx), [ResponsivePageHeader](../../admin/src/components/shared/ResponsivePageHeader.tsx), [RoomVisibilityGlyph](../../admin/src/components/shared/RoomVisibilityGlyph.tsx), [RowList](../../admin/src/components/shared/RowList.tsx), [RunStopButton](../../admin/src/components/shared/RunStopButton.tsx), [SaveStatus](../../admin/src/components/shared/SaveStatus.tsx), [ScopeSelect](../../admin/src/components/shared/ScopeSelect.tsx), [ScreenHeader](../../admin/src/components/shared/ScreenHeader.tsx), [SectionOverflowHint](../../admin/src/components/shared/SectionOverflowHint.tsx), [SessionDebugButton](../../admin/src/components/shared/SessionDebugButton.tsx), [SessionDebugCode](../../admin/src/components/shared/SessionDebugCode.tsx), [SessionDebugDialog](../../admin/src/components/shared/SessionDebugDialog.tsx), [SettingsPanel](../../admin/src/components/shared/SettingsPanel.tsx), [SettingsRows](../../admin/src/components/shared/SettingsRows.tsx), [SetupStep](../../admin/src/components/shared/SetupStep.tsx), [SidePanel](../../admin/src/components/shared/SidePanel.tsx), [SidePanelShell](../../admin/src/components/shared/SidePanelShell.tsx), [SiteAgentChat](../../admin/src/components/shared/SiteAgentChat.tsx), [SiteAgentChatSurface](../../admin/src/components/shared/SiteAgentChatSurface.tsx), [SiteAgentFallbackRail](../../admin/src/components/shared/SiteAgentFallbackRail.tsx), [SiteAgentGlobalRail](../../admin/src/components/shared/SiteAgentGlobalRail.tsx), [SpecialistTeamDiagram](../../admin/src/components/shared/SpecialistTeamDiagram.tsx), [StatTile](../../admin/src/components/shared/StatTile.tsx), [StepHeading](../../admin/src/components/shared/StepHeading.tsx), [SuperAdminGate](../../admin/src/components/shared/SuperAdminGate.tsx), [SwitchRow](../../admin/src/components/shared/SwitchRow.tsx), [TaskTypeMark](../../admin/src/components/shared/TaskTypeMark.tsx), [TeamAvatar](../../admin/src/components/shared/TeamAvatar.tsx), [TeamDiagram](../../admin/src/components/shared/TeamDiagram.tsx), [TeamDiagramList](../../admin/src/components/shared/TeamDiagramList.tsx), [TextFilePreview](../../admin/src/components/shared/TextFilePreview.tsx), [TokenInput](../../admin/src/components/shared/TokenInput.tsx), [ToolBadge](../../admin/src/components/shared/ToolBadge.tsx), [ToolCategoryIcon](../../admin/src/components/shared/ToolCategoryIcon.tsx), [ToolPermissionPill](../../admin/src/components/shared/ToolPermissionPill.tsx), [ToolScreenshots](../../admin/src/components/shared/ToolScreenshots.tsx), [ToolTransportPill](../../admin/src/components/shared/ToolTransportPill.tsx), [UserAvatar](../../admin/src/components/shared/UserAvatar.tsx), [WorkspaceDrawer](../../admin/src/components/shared/WorkspaceDrawer.tsx)

**admin/src/components/shared/catalogue**

[CatalogueCategorySelect](../../admin/src/components/shared/catalogue/CatalogueCategorySelect.tsx), [CatalogueHighlight](../../admin/src/components/shared/catalogue/CatalogueHighlight.tsx), [CatalogueSearchInput](../../admin/src/components/shared/catalogue/CatalogueSearchInput.tsx), [CatalogueShelf](../../admin/src/components/shared/catalogue/CatalogueShelf.tsx), [CatalogueToolbar](../../admin/src/components/shared/catalogue/CatalogueToolbar.tsx)

**admin/src/components/shared/channel-members**

[MemberAgentRow](../../admin/src/components/shared/channel-members/MemberAgentRow.tsx), [MemberUserRow](../../admin/src/components/shared/channel-members/MemberUserRow.tsx), [icons](../../admin/src/components/shared/channel-members/icons.tsx)

**admin/src/components/shared/column-browser**

[ColumnBrowserColumn](../../admin/src/components/shared/column-browser/ColumnBrowserColumn.tsx), [ColumnBrowserItem](../../admin/src/components/shared/column-browser/ColumnBrowserItem.tsx), [ColumnBrowserViewport](../../admin/src/components/shared/column-browser/ColumnBrowserViewport.tsx)

**admin/src/components/shared/markdown-editor**

[AttachmentImageNode](../../admin/src/components/shared/markdown-editor/AttachmentImageNode.tsx), [MarkdownEditor](../../admin/src/components/shared/markdown-editor/MarkdownEditor.tsx), [RichTextToolbar](../../admin/src/components/shared/markdown-editor/RichTextToolbar.tsx)

**admin/src/components/shared/sidebar-menu**

[SidebarMenu](../../admin/src/components/shared/sidebar-menu/SidebarMenu.tsx), [SidebarMenuCollapse](../../admin/src/components/shared/sidebar-menu/SidebarMenuCollapse.tsx), [SidebarMenuList](../../admin/src/components/shared/sidebar-menu/SidebarMenuList.tsx), [SidebarMenuReorder](../../admin/src/components/shared/sidebar-menu/SidebarMenuReorder.tsx), [SidebarMenuRow](../../admin/src/components/shared/sidebar-menu/SidebarMenuRow.tsx), [SidebarRowMenu](../../admin/src/components/shared/sidebar-menu/SidebarRowMenu.tsx)

**admin/src/layouts**

[AdminShellLayout](../../admin/src/layouts/AdminShellLayout.tsx), [DesktopWindowFrame](../../admin/src/layouts/DesktopWindowFrame.tsx), [RootLayout](../../admin/src/layouts/RootLayout.tsx)

**admin/src/layouts/admin-shell**

[AdminScopeSwitch](../../admin/src/layouts/admin-shell/AdminScopeSwitch.tsx), [AdminSectionLinks](../../admin/src/layouts/admin-shell/AdminSectionLinks.tsx), [AdminShellNavigation](../../admin/src/layouts/admin-shell/AdminShellNavigation.tsx), [AdminSidebarNav](../../admin/src/layouts/admin-shell/AdminSidebarNav.tsx), [AlertsBell](../../admin/src/layouts/admin-shell/AlertsBell.tsx), [ClientsIntroGate](../../admin/src/layouts/admin-shell/ClientsIntroGate.tsx), [CommsSidebarNav](../../admin/src/layouts/admin-shell/CommsSidebarNav.tsx), [CreateMenuTrigger](../../admin/src/layouts/admin-shell/CreateMenuTrigger.tsx), [CreateTeamDialog](../../admin/src/layouts/admin-shell/CreateTeamDialog.tsx), [DesktopWindowControls](../../admin/src/layouts/admin-shell/DesktopWindowControls.tsx), [GroupDmSidebarLabel](../../admin/src/layouts/admin-shell/GroupDmSidebarLabel.tsx), [MobileNavDrawer](../../admin/src/layouts/admin-shell/MobileNavDrawer.tsx), [MobileTabBar](../../admin/src/layouts/admin-shell/MobileTabBar.tsx), [NativeCreationBridge](../../admin/src/layouts/admin-shell/NativeCreationBridge.tsx), [NativePhoneNavigationBridge](../../admin/src/layouts/admin-shell/NativePhoneNavigationBridge.tsx), [NativeScreenBarMenu](../../admin/src/layouts/admin-shell/NativeScreenBarMenu.tsx), [NativeSearchOverlay](../../admin/src/layouts/admin-shell/NativeSearchOverlay.tsx), [NativeTabMenu](../../admin/src/layouts/admin-shell/NativeTabMenu.tsx), [PhoneContextualRoot](../../admin/src/layouts/admin-shell/PhoneContextualRoot.tsx), [PhoneNavigationLayer](../../admin/src/layouts/admin-shell/PhoneNavigationLayer.tsx), [PhoneNavigationProvider](../../admin/src/layouts/admin-shell/PhoneNavigationProvider.tsx), [PhoneNavigationViewport](../../admin/src/layouts/admin-shell/PhoneNavigationViewport.tsx), [ProjectsNavDialogs](../../admin/src/layouts/admin-shell/ProjectsNavDialogs.tsx), [ProjectsSidebarNav](../../admin/src/layouts/admin-shell/ProjectsSidebarNav.tsx), [RailTooltip](../../admin/src/layouts/admin-shell/RailTooltip.tsx), [ResizableSidebar](../../admin/src/layouts/admin-shell/ResizableSidebar.tsx), [SettingsSidebarNav](../../admin/src/layouts/admin-shell/SettingsSidebarNav.tsx), [SidebarDialogs](../../admin/src/layouts/admin-shell/SidebarDialogs.tsx), [SidebarNav](../../admin/src/layouts/admin-shell/SidebarNav.tsx), [SidebarRail](../../admin/src/layouts/admin-shell/SidebarRail.tsx), [TabNavigationMenu](../../admin/src/layouts/admin-shell/TabNavigationMenu.tsx), [TeamAddressField](../../admin/src/layouts/admin-shell/TeamAddressField.tsx), [TeamMenu](../../admin/src/layouts/admin-shell/TeamMenu.tsx), [TeamSwitcher](../../admin/src/layouts/admin-shell/TeamSwitcher.tsx), [TopBar](../../admin/src/layouts/admin-shell/TopBar.tsx), [TopBarSearch](../../admin/src/layouts/admin-shell/TopBarSearch.tsx), [TransientMenuContext](../../admin/src/layouts/admin-shell/TransientMenuContext.tsx), [UserMenuPopover](../../admin/src/layouts/admin-shell/UserMenuPopover.tsx), [UserMenuTrigger](../../admin/src/layouts/admin-shell/UserMenuTrigger.tsx), [WindowLayoutPopover](../../admin/src/layouts/admin-shell/WindowLayoutPopover.tsx), [admin-nav-items](../../admin/src/layouts/admin-shell/admin-nav-items.tsx), [settings-nav-items](../../admin/src/layouts/admin-shell/settings-nav-items.tsx), [topbar-navigation](../../admin/src/layouts/admin-shell/topbar-navigation.tsx)

**admin/src/layouts/admin-shell/channels-menu**

[buildChannelsMenuModel](../../admin/src/layouts/admin-shell/channels-menu/buildChannelsMenuModel.tsx), [rows](../../admin/src/layouts/admin-shell/channels-menu/rows.tsx)

**admin/src/layouts/admin-shell/clients-menu**

[buildClientsMenuModel](../../admin/src/layouts/admin-shell/clients-menu/buildClientsMenuModel.tsx)

**admin/src/layouts/admin-shell/projects-menu**

[ProjectSectionsBranch](../../admin/src/layouts/admin-shell/projects-menu/ProjectSectionsBranch.tsx), [buildProjectsMenuModel](../../admin/src/layouts/admin-shell/projects-menu/buildProjectsMenuModel.tsx), [project-section-items](../../admin/src/layouts/admin-shell/projects-menu/project-section-items.tsx)

**admin/src/layouts/admin-shell/user-menu**

[AccountsSection](../../admin/src/layouts/admin-shell/user-menu/AccountsSection.tsx), [PresenceControl](../../admin/src/layouts/admin-shell/user-menu/PresenceControl.tsx), [StatusSection](../../admin/src/layouts/admin-shell/user-menu/StatusSection.tsx)

**admin/src/layouts/tenant**

[OrgPortal](../../admin/src/layouts/tenant/OrgPortal.tsx), [TeamHostSignIn](../../admin/src/layouts/tenant/TeamHostSignIn.tsx), [TeamSwitchCurtain](../../admin/src/layouts/tenant/TeamSwitchCurtain.tsx), [TenantHostGate](../../admin/src/layouts/tenant/TenantHostGate.tsx), [TenantReturnHandoff](../../admin/src/layouts/tenant/TenantReturnHandoff.tsx), [tenant-brand](../../admin/src/layouts/tenant/tenant-brand.tsx)

**admin/src**

[main](../../admin/src/main.tsx), [router-clients-routes](../../admin/src/router-clients-routes.tsx), [router](../../admin/src/router.tsx)

**admin/src/navigation**

[KnowledgePageRedirect](../../admin/src/navigation/KnowledgePageRedirect.tsx), [LocalBackContext](../../admin/src/navigation/LocalBackContext.tsx), [NestedStage](../../admin/src/navigation/NestedStage.tsx), [PhoneBackButton](../../admin/src/navigation/PhoneBackButton.tsx), [PhoneNavigationButton](../../admin/src/navigation/PhoneNavigationButton.tsx), [RedirectRoute](../../admin/src/navigation/RedirectRoute.tsx), [ScreenBarLayer](../../admin/src/navigation/ScreenBarLayer.tsx), [SeededRoute](../../admin/src/navigation/SeededRoute.tsx), [SkipToContentLink](../../admin/src/navigation/SkipToContentLink.tsx), [nav-items](../../admin/src/navigation/nav-items.tsx), [overlay-layer](../../admin/src/navigation/overlay-layer.tsx)

**admin/src/pages**

[AgentCommunicationHistoryPage](../../admin/src/pages/AgentCommunicationHistoryPage.tsx), [AgentCommunicationPage](../../admin/src/pages/AgentCommunicationPage.tsx), [AgentDetailPage](../../admin/src/pages/AgentDetailPage.tsx), [AgentListingPage](../../admin/src/pages/AgentListingPage.tsx), [AgentMailboxPage](../../admin/src/pages/AgentMailboxPage.tsx), [AgentPublishPage](../../admin/src/pages/AgentPublishPage.tsx), [AgentStorePage](../../admin/src/pages/AgentStorePage.tsx), [AgentTodoDetailPage](../../admin/src/pages/AgentTodoDetailPage.tsx), [AgentsPage](../../admin/src/pages/AgentsPage.tsx), [AlertsPage](../../admin/src/pages/AlertsPage.tsx), [AnnouncementsPage](../../admin/src/pages/AnnouncementsPage.tsx), [AppDetailPage](../../admin/src/pages/AppDetailPage.tsx), [AppsPage](../../admin/src/pages/AppsPage.tsx), [AuditLogPage](../../admin/src/pages/AuditLogPage.tsx), [BillingCyclesPage](../../admin/src/pages/BillingCyclesPage.tsx), [BillingInvoicesPage](../../admin/src/pages/BillingInvoicesPage.tsx), [BootstrapPage](../../admin/src/pages/BootstrapPage.tsx), [ChannelConversationComposePage](../../admin/src/pages/ChannelConversationComposePage.tsx), [ChannelsPage](../../admin/src/pages/ChannelsPage.tsx), [CommsAccountsPage](../../admin/src/pages/CommsAccountsPage.tsx), [CommsPage](../../admin/src/pages/CommsPage.tsx), [ComputerDetailPage](../../admin/src/pages/ComputerDetailPage.tsx), [ComputersPage](../../admin/src/pages/ComputersPage.tsx), [ConnectedMailPage](../../admin/src/pages/ConnectedMailPage.tsx), [ContactFormPublicPage](../../admin/src/pages/ContactFormPublicPage.tsx), [DocumentWindowPage](../../admin/src/pages/DocumentWindowPage.tsx), [ExecutorSessionPage](../../admin/src/pages/ExecutorSessionPage.tsx), [ExecutorSessionsPage](../../admin/src/pages/ExecutorSessionsPage.tsx), [ExternalAuthCompletionPage](../../admin/src/pages/ExternalAuthCompletionPage.tsx), [FeedbackPage](../../admin/src/pages/FeedbackPage.tsx), [KnowledgeBasePage](../../admin/src/pages/KnowledgeBasePage.tsx), [LoginPage](../../admin/src/pages/LoginPage.tsx), [LoginRoute](../../admin/src/pages/LoginRoute.tsx), [NewsPage](../../admin/src/pages/NewsPage.tsx), [NewsletterSubscribePage](../../admin/src/pages/NewsletterSubscribePage.tsx), [NewsletterUnsubscribePage](../../admin/src/pages/NewsletterUnsubscribePage.tsx), [NotFoundPage](../../admin/src/pages/NotFoundPage.tsx), [OpsHealthPage](../../admin/src/pages/OpsHealthPage.tsx), [PolicyPage](../../admin/src/pages/PolicyPage.tsx), [ProjectsIndexPage](../../admin/src/pages/ProjectsIndexPage.tsx), [RouteErrorPage](../../admin/src/pages/RouteErrorPage.tsx), [SearchPage](../../admin/src/pages/SearchPage.tsx), [SiteAgentEmbedPage](../../admin/src/pages/SiteAgentEmbedPage.tsx), [SiteAgentSignInPage](../../admin/src/pages/SiteAgentSignInPage.tsx), [TaskSetCreatePage](../../admin/src/pages/TaskSetCreatePage.tsx), [TaskSetDetailPage](../../admin/src/pages/TaskSetDetailPage.tsx), [TaskSetsPage](../../admin/src/pages/TaskSetsPage.tsx), [ThreadsPage](../../admin/src/pages/ThreadsPage.tsx), [TokenUsagePage](../../admin/src/pages/TokenUsagePage.tsx), [ToolDetailPage](../../admin/src/pages/ToolDetailPage.tsx), [ToolsPage](../../admin/src/pages/ToolsPage.tsx), [TriggerDetailPage](../../admin/src/pages/TriggerDetailPage.tsx), [TriggersPage](../../admin/src/pages/TriggersPage.tsx), [UnreadMessagesPage](../../admin/src/pages/UnreadMessagesPage.tsx), [WorkflowDesignerPage](../../admin/src/pages/WorkflowDesignerPage.tsx), [WorkflowsPage](../../admin/src/pages/WorkflowsPage.tsx)

**admin/src/pages/admin**

[AddEmailAddressPage](../../admin/src/pages/admin/AddEmailAddressPage.tsx), [AgentStoreReviewPage](../../admin/src/pages/admin/AgentStoreReviewPage.tsx), [AgentStoreSubmissionPage](../../admin/src/pages/admin/AgentStoreSubmissionPage.tsx), [AuditEntryPage](../../admin/src/pages/admin/AuditEntryPage.tsx), [AutomationsPage](../../admin/src/pages/admin/AutomationsPage.tsx), [CompanyConnectionsPage](../../admin/src/pages/admin/CompanyConnectionsPage.tsx), [EmailAddressesPage](../../admin/src/pages/admin/EmailAddressesPage.tsx), [KeysPage](../../admin/src/pages/admin/KeysPage.tsx), [LocalPeopleRoster](../../admin/src/pages/admin/LocalPeopleRoster.tsx), [ModelChoicesPage](../../admin/src/pages/admin/ModelChoicesPage.tsx), [ModelLevelsPage](../../admin/src/pages/admin/ModelLevelsPage.tsx), [ModelPricingPage](../../admin/src/pages/admin/ModelPricingPage.tsx), [ModelProfilesPage](../../admin/src/pages/admin/ModelProfilesPage.tsx), [ModelsPage](../../admin/src/pages/admin/ModelsPage.tsx), [OrganizationPage](../../admin/src/pages/admin/OrganizationPage.tsx), [OrganizationSecurityPage](../../admin/src/pages/admin/OrganizationSecurityPage.tsx), [OrganizationSsoPage](../../admin/src/pages/admin/OrganizationSsoPage.tsx), [OverviewPage](../../admin/src/pages/admin/OverviewPage.tsx), [PeoplePage](../../admin/src/pages/admin/PeoplePage.tsx), [PlatformSkillsPage](../../admin/src/pages/admin/PlatformSkillsPage.tsx), [SessionDebugPage](../../admin/src/pages/admin/SessionDebugPage.tsx), [SiteAgentsPage](../../admin/src/pages/admin/SiteAgentsPage.tsx), [SmsAddNumberPage](../../admin/src/pages/admin/SmsAddNumberPage.tsx), [SmsApplicationPage](../../admin/src/pages/admin/SmsApplicationPage.tsx), [SmsNumberPage](../../admin/src/pages/admin/SmsNumberPage.tsx), [SmsNumbersPage](../../admin/src/pages/admin/SmsNumbersPage.tsx), [SmsTeamNumberPage](../../admin/src/pages/admin/SmsTeamNumberPage.tsx), [TeamPage](../../admin/src/pages/admin/TeamPage.tsx), [TeamsPage](../../admin/src/pages/admin/TeamsPage.tsx), [TelemetryPage](../../admin/src/pages/admin/TelemetryPage.tsx), [ToolFeedbackPage](../../admin/src/pages/admin/ToolFeedbackPage.tsx), [UsagePage](../../admin/src/pages/admin/UsagePage.tsx)

**admin/src/pages/admin/integrations**

[GoogleWorkspaceIntegration](../../admin/src/pages/admin/integrations/GoogleWorkspaceIntegration.tsx), [IntegrationConnect](../../admin/src/pages/admin/integrations/IntegrationConnect.tsx), [IntegrationPage](../../admin/src/pages/admin/integrations/IntegrationPage.tsx)

**admin/src/pages/channels**

[ThreadInboxCard](../../admin/src/pages/channels/ThreadInboxCard.tsx)

**admin/src/pages/comms**

[ChannelActivationForm](../../admin/src/pages/comms/ChannelActivationForm.tsx), [ChannelAgentsSection](../../admin/src/pages/comms/ChannelAgentsSection.tsx), [ChannelDetail](../../admin/src/pages/comms/ChannelDetail.tsx), [ChannelDisconnectSection](../../admin/src/pages/comms/ChannelDisconnectSection.tsx), [ChannelIncomingSection](../../admin/src/pages/comms/ChannelIncomingSection.tsx), [ChannelList](../../admin/src/pages/comms/ChannelList.tsx), [ChannelPeopleSection](../../admin/src/pages/comms/ChannelPeopleSection.tsx), [ChannelRepliesSection](../../admin/src/pages/comms/ChannelRepliesSection.tsx), [CommsActivityHistory](../../admin/src/pages/comms/CommsActivityHistory.tsx), [CommsActivityPage](../../admin/src/pages/comms/CommsActivityPage.tsx), [CommsBusinessDetailPage](../../admin/src/pages/comms/CommsBusinessDetailPage.tsx), [CommsBusinessesPage](../../admin/src/pages/comms/CommsBusinessesPage.tsx), [CommsContactDetailPage](../../admin/src/pages/comms/CommsContactDetailPage.tsx), [CommsContactFormsPage](../../admin/src/pages/comms/CommsContactFormsPage.tsx), [CommsContactsPage](../../admin/src/pages/comms/CommsContactsPage.tsx), [CommsCrmFieldsPage](../../admin/src/pages/comms/CommsCrmFieldsPage.tsx), [CommsCrmSettingsPage](../../admin/src/pages/comms/CommsCrmSettingsPage.tsx), [CommsCustomerDetailPage](../../admin/src/pages/comms/CommsCustomerDetailPage.tsx), [CommsDashboardPage](../../admin/src/pages/comms/CommsDashboardPage.tsx), [CommsLocationsPage](../../admin/src/pages/comms/CommsLocationsPage.tsx), [CommsNewsletterCampaignPage](../../admin/src/pages/comms/CommsNewsletterCampaignPage.tsx), [CommsNewsletterContentPage](../../admin/src/pages/comms/CommsNewsletterContentPage.tsx), [CommsNewsletterFormPage](../../admin/src/pages/comms/CommsNewsletterFormPage.tsx), [CommsNewsletterPage](../../admin/src/pages/comms/CommsNewsletterPage.tsx), [CommsObjectsPage](../../admin/src/pages/comms/CommsObjectsPage.tsx), [CommsProfileModelPage](../../admin/src/pages/comms/CommsProfileModelPage.tsx), [CommsRecordDetailPage](../../admin/src/pages/comms/CommsRecordDetailPage.tsx), [CommsSavedRepliesPage](../../admin/src/pages/comms/CommsSavedRepliesPage.tsx), [CommsTranslationSettingsPage](../../admin/src/pages/comms/CommsTranslationSettingsPage.tsx), [ConnectMetaForm](../../admin/src/pages/comms/ConnectMetaForm.tsx), [ConnectMetaPage](../../admin/src/pages/comms/ConnectMetaPage.tsx), [WebsiteChatAnswersSection](../../admin/src/pages/comms/WebsiteChatAnswersSection.tsx), [WebsiteChatPage](../../admin/src/pages/comms/WebsiteChatPage.tsx)

**admin/src/pages/feedback**

[FeedbackComposer](../../admin/src/pages/feedback/FeedbackComposer.tsx), [FeedbackList](../../admin/src/pages/feedback/FeedbackList.tsx)

**admin/src/pages/login**

[SignedInAccountsChooser](../../admin/src/pages/login/SignedInAccountsChooser.tsx)

**admin/src/pages/project**

[BoardSettingsPage](../../admin/src/pages/project/BoardSettingsPage.tsx), [ProjectBacklogTab](../../admin/src/pages/project/ProjectBacklogTab.tsx), [ProjectBoardTab](../../admin/src/pages/project/ProjectBoardTab.tsx), [ProjectDashboardPage](../../admin/src/pages/project/ProjectDashboardPage.tsx), [ProjectDashboardsTab](../../admin/src/pages/project/ProjectDashboardsTab.tsx), [ProjectDirectoryPage](../../admin/src/pages/project/ProjectDirectoryPage.tsx), [ProjectDocsTab](../../admin/src/pages/project/ProjectDocsTab.tsx), [ProjectInsightsTab](../../admin/src/pages/project/ProjectInsightsTab.tsx), [ProjectSettingsPage](../../admin/src/pages/project/ProjectSettingsPage.tsx), [ProjectView](../../admin/src/pages/project/ProjectView.tsx)

**admin/src/pages/project/settings**

[ArchivedBoardSection](../../admin/src/pages/project/settings/ArchivedBoardSection.tsx), [BoardColumnsEditor](../../admin/src/pages/project/settings/BoardColumnsEditor.tsx), [BoardProjectManager](../../admin/src/pages/project/settings/BoardProjectManager.tsx), [BoardRemovalSection](../../admin/src/pages/project/settings/BoardRemovalSection.tsx), [BoardWatchersEditor](../../admin/src/pages/project/settings/BoardWatchersEditor.tsx), [ConnectSourceDialog](../../admin/src/pages/project/settings/ConnectSourceDialog.tsx), [CredentialFormFields](../../admin/src/pages/project/settings/CredentialFormFields.tsx), [DeleteTaskTypeDialog](../../admin/src/pages/project/settings/DeleteTaskTypeDialog.tsx), [FieldsSettingsSection](../../admin/src/pages/project/settings/FieldsSettingsSection.tsx), [LabelsSettingsSection](../../admin/src/pages/project/settings/LabelsSettingsSection.tsx), [LinearBoardDestinationFields](../../admin/src/pages/project/settings/LinearBoardDestinationFields.tsx), [LinearBoardSetupSection](../../admin/src/pages/project/settings/LinearBoardSetupSection.tsx), [ProjectBoardsSection](../../admin/src/pages/project/settings/ProjectBoardsSection.tsx), [ProjectComputersSection](../../admin/src/pages/project/settings/ProjectComputersSection.tsx), [ProjectDeleteSection](../../admin/src/pages/project/settings/ProjectDeleteSection.tsx), [ProjectGeneralSection](../../admin/src/pages/project/settings/ProjectGeneralSection.tsx), [ProjectPeopleSection](../../admin/src/pages/project/settings/ProjectPeopleSection.tsx), [ProjectPictureField](../../admin/src/pages/project/settings/ProjectPictureField.tsx), [SourceMappingPanel](../../admin/src/pages/project/settings/SourceMappingPanel.tsx), [SourcesSettingsSection](../../admin/src/pages/project/settings/SourcesSettingsSection.tsx), [TaskTypeIconPicker](../../admin/src/pages/project/settings/TaskTypeIconPicker.tsx), [TaskTypeRow](../../admin/src/pages/project/settings/TaskTypeRow.tsx), [TypesSettingsSection](../../admin/src/pages/project/settings/TypesSettingsSection.tsx)

**admin/src/pages/settings**

[AccountPage](../../admin/src/pages/settings/AccountPage.tsx), [AppearancePage](../../admin/src/pages/settings/AppearancePage.tsx), [ConnectionsPage](../../admin/src/pages/settings/ConnectionsPage.tsx), [FeedbackBanner](../../admin/src/pages/settings/FeedbackBanner.tsx), [GooglePage](../../admin/src/pages/settings/GooglePage.tsx), [HubSpotSyncPage](../../admin/src/pages/settings/HubSpotSyncPage.tsx), [NotificationsPage](../../admin/src/pages/settings/NotificationsPage.tsx), [OrganizationAdministrationGate](../../admin/src/pages/settings/OrganizationAdministrationGate.tsx), [OrganizationPairedAgentsPage](../../admin/src/pages/settings/OrganizationPairedAgentsPage.tsx), [PairedAgentDetailPage](../../admin/src/pages/settings/PairedAgentDetailPage.tsx), [PushCredentialsPage](../../admin/src/pages/settings/PushCredentialsPage.tsx), [SecretsPage](../../admin/src/pages/settings/SecretsPage.tsx), [SecretsPanel](../../admin/src/pages/settings/SecretsPanel.tsx), [SecurityPage](../../admin/src/pages/settings/SecurityPage.tsx), [SettingsProfilePage](../../admin/src/pages/settings/SettingsProfilePage.tsx), [StatusDetailPage](../../admin/src/pages/settings/StatusDetailPage.tsx), [StatusesPage](../../admin/src/pages/settings/StatusesPage.tsx), [TelephoneProfileCalls](../../admin/src/pages/settings/TelephoneProfileCalls.tsx), [TelephoneProfileSection](../../admin/src/pages/settings/TelephoneProfileSection.tsx)

**admin/src/pages/settings/appearance**

[AppIconPanel](../../admin/src/pages/settings/appearance/AppIconPanel.tsx), [ColoursPanel](../../admin/src/pages/settings/appearance/ColoursPanel.tsx), [NavigationStylePanel](../../admin/src/pages/settings/appearance/NavigationStylePanel.tsx), [TypePanel](../../admin/src/pages/settings/appearance/TypePanel.tsx)

**admin/src/pages/settings/connections**

[AddSendAuthorization](../../admin/src/pages/settings/connections/AddSendAuthorization.tsx), [AiPlanAccountControls](../../admin/src/pages/settings/connections/AiPlanAccountControls.tsx), [CommsAccountSections](../../admin/src/pages/settings/connections/CommsAccountSections.tsx), [ConnectionPermissions](../../admin/src/pages/settings/connections/ConnectionPermissions.tsx), [DeviceLinkDialog](../../admin/src/pages/settings/connections/DeviceLinkDialog.tsx), [ModelSubscriptionSection](../../admin/src/pages/settings/connections/ModelSubscriptionSection.tsx), [ProjectToolConnections](../../admin/src/pages/settings/connections/ProjectToolConnections.tsx), [SendAuthorizationSection](../../admin/src/pages/settings/connections/SendAuthorizationSection.tsx), [SendBoundaryEditor](../../admin/src/pages/settings/connections/SendBoundaryEditor.tsx), [TicketsAccountControls](../../admin/src/pages/settings/connections/TicketsAccountControls.tsx)

**admin/src/pages/settings/notifications**

[BrowserNotificationsSection](../../admin/src/pages/settings/notifications/BrowserNotificationsSection.tsx), [MutedConversationsSection](../../admin/src/pages/settings/notifications/MutedConversationsSection.tsx), [NotificationPreferencesForm](../../admin/src/pages/settings/notifications/NotificationPreferencesForm.tsx), [notification-preference-controls](../../admin/src/pages/settings/notifications/notification-preference-controls.tsx)

**admin/src/pages/settings/organization**

[LogoPanel](../../admin/src/pages/settings/organization/LogoPanel.tsx), [OrganizationAppearancePage](../../admin/src/pages/settings/organization/OrganizationAppearancePage.tsx), [OrganizationProfilePage](../../admin/src/pages/settings/organization/OrganizationProfilePage.tsx), [ThemeChecks](../../admin/src/pages/settings/organization/ThemeChecks.tsx)

**admin/src/pages/settings/push**

[ApnsCard](../../admin/src/pages/settings/push/ApnsCard.tsx), [FcmCard](../../admin/src/pages/settings/push/FcmCard.tsx), [push-status](../../admin/src/pages/settings/push/push-status.tsx)

**admin/src/pages/settings/statuses**

[CreateStatusDialog](../../admin/src/pages/settings/statuses/CreateStatusDialog.tsx), [StatusEmojiPicker](../../admin/src/pages/settings/statuses/StatusEmojiPicker.tsx), [StatusScheduleForm](../../admin/src/pages/settings/statuses/StatusScheduleForm.tsx), [StatusesTable](../../admin/src/pages/settings/statuses/StatusesTable.tsx)

**admin/src/pages/settings/team**

[TeamAvatarPanel](../../admin/src/pages/settings/team/TeamAvatarPanel.tsx), [TeamCallProvider](../../admin/src/pages/settings/team/TeamCallProvider.tsx), [TeamOverridesPage](../../admin/src/pages/settings/team/TeamOverridesPage.tsx), [TeamProfilePage](../../admin/src/pages/settings/team/TeamProfilePage.tsx)

**admin/src/providers**

[AgentIdentityProvider](../../admin/src/providers/AgentIdentityProvider.tsx), [ApiClientProvider](../../admin/src/providers/ApiClientProvider.tsx), [AppProvider](../../admin/src/providers/AppProvider.tsx), [AuthSessionProvider](../../admin/src/providers/AuthSessionProvider.tsx), [ExternalAuthProvider](../../admin/src/providers/ExternalAuthProvider.tsx), [FocusModeProvider](../../admin/src/providers/FocusModeProvider.tsx), [FontScaleProvider](../../admin/src/providers/FontScaleProvider.tsx), [IncomingCallProvider](../../admin/src/providers/IncomingCallProvider.tsx), [LocalizationProvider](../../admin/src/providers/LocalizationProvider.tsx), [PresenceProvider](../../admin/src/providers/PresenceProvider.tsx), [QueryProvider](../../admin/src/providers/QueryProvider.tsx), [ShakeFeedbackContext](../../admin/src/providers/ShakeFeedbackContext.tsx), [ShellEnvironmentProvider](../../admin/src/providers/ShellEnvironmentProvider.tsx), [ShellStateContext](../../admin/src/providers/ShellStateContext.tsx), [SiteAgentHostProvider](../../admin/src/providers/SiteAgentHostProvider.tsx), [SiteAgentProvider](../../admin/src/providers/SiteAgentProvider.tsx), [TeamQueryProvider](../../admin/src/providers/TeamQueryProvider.tsx), [ThemeProvider](../../admin/src/providers/ThemeProvider.tsx), [ToastProvider](../../admin/src/providers/ToastProvider.tsx)

### web/src: 35 TSX files

**web/src**

[App](../../web/src/App.tsx), [main](../../web/src/main.tsx), [routes](../../web/src/routes.tsx)

**web/src/home**

[ai-demos](../../web/src/home/ai-demos.tsx), [assistant](../../web/src/home/assistant.tsx), [blocks](../../web/src/home/blocks.tsx), [closing](../../web/src/home/closing.tsx), [control](../../web/src/home/control.tsx), [header](../../web/src/home/header.tsx), [hero-headline](../../web/src/home/hero-headline.tsx), [hero](../../web/src/home/hero.tsx), [newsletter-signup](../../web/src/home/newsletter-signup.tsx), [people-back](../../web/src/home/people-back.tsx), [pricing](../../web/src/home/pricing.tsx), [sales](../../web/src/home/sales.tsx), [streaks](../../web/src/home/streaks.tsx), [support-chat](../../web/src/home/support-chat.tsx), [ui](../../web/src/home/ui.tsx), [under-the-hood](../../web/src/home/under-the-hood.tsx), [wave](../../web/src/home/wave.tsx)

**web/src/pages**

[api](../../web/src/pages/api.tsx), [connect](../../web/src/pages/connect.tsx), [contact](../../web/src/pages/contact.tsx), [eu](../../web/src/pages/eu.tsx), [executor-setup](../../web/src/pages/executor-setup.tsx), [executors](../../web/src/pages/executors.tsx), [installation](../../web/src/pages/installation.tsx), [mcp](../../web/src/pages/mcp.tsx), [not-found](../../web/src/pages/not-found.tsx), [privacy](../../web/src/pages/privacy.tsx), [shell](../../web/src/pages/shell.tsx), [site-agents](../../web/src/pages/site-agents.tsx), [terms](../../web/src/pages/terms.tsx)

**web/src/signed-in-teams**

[SignedInTeams](../../web/src/signed-in-teams/SignedInTeams.tsx), [use-landing-teams](../../web/src/signed-in-teams/use-landing-teams.tsx)

### mobile/src: 16 TSX files

**mobile/src/components**

[AndroidTabletTabBar](../../mobile/src/components/AndroidTabletTabBar.tsx), [IpadNativeAccountMenu](../../mobile/src/components/IpadNativeAccountMenu.tsx), [IpadNativeChrome](../../mobile/src/components/IpadNativeChrome.tsx), [IpadNativeChromeSurface](../../mobile/src/components/IpadNativeChromeSurface.tsx), [IpadNativeTabBar](../../mobile/src/components/IpadNativeTabBar.tsx), [IpadNativeTeamSwitcher](../../mobile/src/components/IpadNativeTeamSwitcher.tsx), [IphoneNativeTabBar](../../mobile/src/components/IphoneNativeTabBar.tsx), [MobileAdminWebView](../../mobile/src/components/MobileAdminWebView.tsx), [NativeConnectionRecovery](../../mobile/src/components/NativeConnectionRecovery.tsx), [NativeCreationMenu](../../mobile/src/components/NativeCreationMenu.tsx), [NativeFocusModeButton](../../mobile/src/components/NativeFocusModeButton.tsx), [NativeScreenBar](../../mobile/src/components/NativeScreenBar.tsx), [NativeScreenBarRow](../../mobile/src/components/NativeScreenBarRow.tsx), [NativeShellFrame](../../mobile/src/components/NativeShellFrame.tsx), [NativeTeamAvatar](../../mobile/src/components/NativeTeamAvatar.tsx)

**mobile/src/i18n**

[native](../../mobile/src/i18n/native.tsx)

