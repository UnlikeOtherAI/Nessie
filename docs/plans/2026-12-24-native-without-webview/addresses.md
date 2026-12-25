# Web addresses and the native screen that opens each

Compiled 2026-12-24 from `admin/src/router*.tsx`, `admin/src/family/*/routes.tsx` and `admin/src/navigation/*surfaces.ts`.
Each address was filled with sample ids and resolved through `resolveAddress` in `mobile/src/core/navigation/presenter.ts`
for both platforms, phone and two-column; screen names were read from the Swift and Kotlin sources.
No app was built or run for this table, so it says which screen claims an address, not that the screen works.

"…" continues the address before it. ADMIN means the Admin screen of that address (`NativeAdminPage`, controllers in `admin/src/pages/admin/native-admin/`).

## Conversations

| Web address | iOS | Android |
| --- | --- | --- |
| / → /channels | Channels home | `ChannelsPage` |
| /channels | Channels list | `ChannelsPage` |
| /channels/new | new message sheet | `CreationPage` |
| /channels/:channelId, …/threads/:threadId, …/threads/:threadId/replies/:rootMessageId | `ChatScreenController` | `ConversationPage` |
| /channels/:channelId/info, …/info/members, …/info/members/add, and the same under /threads/:threadId | `ChannelInfoView` | `ConversationPage` |
| /channels/:channelId/search | `ChannelDetails` | `ConversationPage` |
| /channels/:channelId/tools/:toolId (`conversations`, `browser`) | `RoomConversationsToolView`, `ChannelBrowserTool` | `ConversationPage` |
| /channels/:channelId/threads/:threadId/dashboards/:dashboardId | `ProjectDashboardDetailPage` | `DashboardPage` |
| /threads, /channels/threads, /channels/inbox/threads | `NativeThreadsInboxView` | `ThreadsPage` |
| /unread-messages, /channels/inbox/unread, /channels/inbox/direct, /channels/inbox/shared, /channels/inbox/projects/:projectId | `NativeUnreadTriageView` | `UnreadPage` |
| /channels/inbox, /channels/inbox/all, /channels/inbox/mail/compose, /channels/inbox/mail/:source/:accountId, …/threads/:threadId, …/compose | `NativeMailInboxView`, `NativeMailThreadView` | `MailPage` |
| /mail, /mail/:source/:accountId, …/threads/:threadId, …/compose | same mail screens | `MailPage` |
| /alerts | `ChatAlertsView` | `AlertsPage` |

## Clients

| Web address | iOS | Android |
| --- | --- | --- |
| /comms | Clients menu; `ClientsWorkPage` beside the list | same |
| /comms/dashboard | `ClientsWorkPage` | `ClientWorkPage` |
| /comms/tasks, /comms/tasks/:taskId | `ClientsWorkPage` | `TasksPage`, `TaskDetailPage` |
| /comms/inbox, /comms/conversations/:id, …/client | `ClientsInboxPage` | `ClientInboxPage` |
| /comms/outbox, /comms/outbox/:itemId, /comms/outreach, …/batches/:batchId, …/templates/:templateId | `ClientsOutreachPage` | `OutreachPage` |
| /comms/customers, /comms/customers/:contactId | `ClientsContactsPage` | `ContactsPage` |
| /comms/customers/:provider/:teamId/:recordId, /comms/objects/:provider/:teamId, …/:objectId, /comms/records/:provider/:teamId/:objectId/:recordId, /comms/profile-model/:provider/:teamId, /comms/businesses, …/:provider/:teamId/:recordId, /comms/locations | `ClientsRecordsPage` | `RecordsPage` |
| /comms/crm-settings, /comms/fields/:kind, /comms/sales-lifecycle, /comms/saved-replies, /comms/email-tracking, /comms/translation-settings | `ClientsSettingsPage` | `ClientSettingsPage` |
| /comms/newsletter, …/campaigns/:campaignId, …/content, …/forms/:formId | `ClientsNewsletterPage` | `NewsletterPage`, `FormsPage` |
| /comms/contact-forms, …/:formId | `ClientsFormsPage` | `FormsPage` |
| /comms/accounts, …/connect, …/:id, …/activity, …/activity/threads/:threadId, …/replies/:rootMessageId | `ClientsAccountsPage` | `AccountsPage` |
| /calendar | `ClientsCalendarPage` | `CalendarPage` |

## Projects, documents, search

| Web address | iOS | Android |
| --- | --- | --- |
| /projects | `ProjectsMenuPage` (iPad: `ProjectsDirectoryPage`) | `ProjectsMenuPage`, `ProjectsDirectoryPage` |
| /projects/directory | `ProjectsDirectoryPage` | `ProjectsDirectoryPage` |
| /projects/shared-boards/:shareId | `ProjectSharedBoardPage` | `ProjectSharedBoardPage` |
| /projects/security/:projectId, …/findings/:findingId | `ProjectSecurityPage`, `ProjectSecurityFindingPage` | same names |
| /projects/:projectId, …/board, …/backlog, …/insights | `ProjectOverviewPage`, `ProjectBoardPage`, `ProjectBacklogPage`, `ProjectInsightsPage` | same names |
| /projects/:projectId/boards/:boardId/settings, /projects/:projectId/settings | `ProjectBoardSettingsPage`, `ProjectSettingsNativePage` | `ProjectBoardSettingsPage`, `ProjectSettingsPage` |
| /projects/:projectId/docs, …/spaces/:spaceId, …/items/* | `ProjectDocsPage` | `DocsPlaceScreen` |
| /projects/:projectId/docs/tables, …/import, …/:tableId, …/rows/:rowId | `ProjectTablesPage` | `ProjectTablesPage` |
| /projects/:projectId/dashboards, …/:dashboardId, …/designer, …/designer/replies/:rootMessageId, …/designer/tools/:toolId | `ProjectDashboardsListPage`, `ProjectDashboardDetailPage` | `ProjectDashboardsPage`, `ProjectDashboardDetailPage` |
| /knowledge-base, …/latest, …/shared-with-me, …/agents, …/agents/:agentId, …/spaces/:spaceId, …/items/*, …/views/:productView, /knowledge-base/pages/:pageId (forwards to ?pageId=) | `KnowledgeBaseNativePage` | `KnowledgeBaseNativePage` |
| /knowledge-base/tables, …/import, …/deleted, …/:tableId, …/rows/:rowId | `KnowledgeBaseNativePage` (tables) | `KnowledgeBaseNativePage` |
| /documents/:spaceId/:pageId | `KnowledgeBaseNativePage` | `KnowledgeBaseNativePage` |
| /search | `GlobalSearchNativePage` | `GlobalSearchNativePage` |
| /news | `NewsNativePage` | `NewsNativePage` |
| /feedback (help button on the iPad and tablet bar) | `FeedbackNativePage` | `FeedbackNativePage` |
| /browser-window/:sessionId (Nessie Desktop's pop-out) | `ChannelBrowserWindowPage` | `BrowserWindowPage` |

## Dev

| Web address | iOS | Android |
| --- | --- | --- |
| /dev, /dev/work | Dev menu, `DevWorkPage` | `DevWork` |
| /dev/work/:taskId, …/sessions/:sessionId | ticket and session log pages | `DevTicket`, `DevLog` |
| /dev/machines, /dev/computers/:executorId | machines and monitor pages | `DevMachines`, `DevMonitor`, `DevMachine` |
| /dev/builderella, /dev/builds/:buildId, /dev/failing-ci, /dev/model-preferences | `DevBuilds`, `DevCI`, fleet and model pages | `DevFleets`, `DevBuilds`, `DevCI`, `DevModels` |
| /dev/deeptest, …/agreement, …/example, …/findings/:findingId | DeepTest pages | `DevDeepTest`, `DevDeepTestExample` |
| /dev/t3/:executorId/:sessionId, /dev/:executorId/:sessionId | T3 and computer session pages | `DevT3`, `ComputerSessionViewer` |

## Finance (each iOS name below is the section view in `FinancePage.swift`; Android `FinancePage` draws the same section)

| Web address | iOS | Android |
| --- | --- | --- |
| /finance, /finance/live | `FinanceMenu` / `FinanceHome` | `FinancePage` |
| /finance/live/me, …/payslips/:ownPayslipId, …/receipts/new, …/receipts/:submissionId | `FinanceReceipts`, `FinancePayslips`, `FinancePayrollDetails`, `FinanceTime` | `FinancePage` |
| /finance/live/payroll, …/runs/new, …/runs/:runId, …/correct, …/people/:workerId, …/import, /finance/live/payroll/people, …/new, …/import, …/:workerId, …/payslips/:payslipId, …/time | `StaffPayroll`, `FinanceTime` | `FinancePage` |
| /finance/live/clients, …/:provider/:teamId/:bindingId/:objectId/:recordId | `FinanceCustomers` | `FinancePage` |
| /finance/live/drafts, …/:draftId, /finance/live/invoices, …/preparations, …/:preparationId, …/:documentId, /finance/live/credits (same three), /finance/live/settlements, …/:settlementId | `FinanceDrafts`, `FinancePreparations`, `FinanceDocuments`, `FinanceSettlements` | `FinancePage` |
| /finance/live/cash/:cashArea, …/:cashRecordId, …/edit/:cashAction, …/:cashRecordId/edit/:cashAction, /finance/live/cash/suppliers/bills | `FinanceCashList`, `CashMovement`, `CashEditor`, `CashPlans`, `Payables`, `FinanceBank`, `FinanceReports`, `CashReceiptPage`, `CashLookup` | `FinancePage` |
| /finance/live/month-end, /finance/live/compliance, /finance/live/issuer | `FinanceMonthEnd`, `FinanceCompliance`, `FinanceIssuer` | `FinancePage` |
| /finance/live/general-ledger, …/:ledgerArea, …/accounts/new, …/journals/:journalId | `FinanceLedger` | `FinancePage` |
| /admin/finance (`?section=`) | `BankConnections`, `FinanceBusinesses`, `CashLabels`, `CashReporting`, `FinanceAccess`, `FinancePayrollSetup`, `FinanceIssuer`, `FinanceLedger` | `FinancePage` |
| /finance/live/* (anything else) | missing: says it cannot open this here | missing: same |

## Admin and settings

| Web address | iOS | Android |
| --- | --- | --- |
| /admin, /settings | menu column; iPad opens /admin/agents or /settings/profile | same |
| /admin/agents, …/new, …/:agentId, …/publish, …/mailbox, …/todos/:todoId, …/todo-templates/:templateId, …/communications, …/communications/:communicationId | ADMIN | ADMIN |
| /admin/site-agents, …/new, …/:installationId, /admin/agent-store, …/:slug, /admin/apps, …/:slug, /admin/apps/integrations/:slug | ADMIN | ADMIN |
| /admin/computers, …/:executorId, /admin/computers/sessions, /admin/computers/:executorId/sessions/:sessionId | ADMIN; sessions use the Dev session views | ADMIN; `ComputerSessionViewer` |
| /admin/automations, …/triggers/:triggerId, …/batch-jobs/new, …/batch-jobs/:taskSetId, …/workflows/designer, …/:workflowTemplateId | ADMIN | ADMIN |
| /admin/overview, /admin/people, …/:userId/conversations, /admin/teams, …/:teamId, /admin/phone-numbers, …/new, …/applications/:applicationId, …/:numberId, /admin/teams/:teamId/phone-numbers/:numberId | ADMIN | ADMIN |
| /admin/email-addresses, …/new, …/:accountId, /admin/connections, …/:accountId, /admin/enterprise, /admin/organisation, /admin/models, /admin/usage | ADMIN | ADMIN |
| /admin/billing, …/cycles, …/invoices, /admin/security, …/audit/:entryId, …/programs/:credentialId | ADMIN | ADMIN |
| /admin/advanced/tools, …/:toolId, /admin/advanced/browsers, …/super-users, …/access-rules, …/announcements, …/pricing, …/models, …/model-profiles, …/telemetry, …/health, …/push, …/debug | ADMIN | ADMIN |
| /admin/advanced/skills, …/:skillId, …/pages/:pageId, …/tool-feedback, …/:reportId, …/agent-store-review, …/:versionId, …/safeguarding, …/:caseId, …/agent-templates, …/:key, …/add-agent, …/agents/:memberId | ADMIN | ADMIN |
| /admin/personal/{profile,notifications,appearance,status,status/:statusId,google,google/:accountId,accounts,accounts/:accountId,computers,security/programs/:credentialId} | ADMIN | ADMIN |
| /settings/{profile,notifications,appearance,status,status/:statusId,google,google/:accountId,accounts,accounts/:accountId,computers,security,security/programs/:credentialId} | ADMIN | ADMIN |
| /admin/keys, /admin/personal/{keys,usage,security,hubspot}, /settings/{keys,usage,hubspot} | forwarded as the web router does, then ADMIN | same |

## Nessie Family

| Web address | iOS | Android |
| --- | --- | --- |
| /family | `FamilyHomePage` | `FamilyHomePage` |
| /family/chat, …/new, …/:channelId, …/threads/:threadId/replies/:rootMessageId | `FamilyChatsPage`, `FamilyNewChatPage`, `FamilyConversationPage` (iPad: list beside) | same names (tablet: list beside) |
| /family/lists, …/:boardId, /family/calendar | `FamilyListsPage`, `FamilyListPage`, `FamilyCalendarPage` | same names |
| /family/notes, …/:pageId, /family/helpers, /family/safe | `FamilyNotesPage`, `FamilyHelpersPage`, `FamilySafePage` | same names |
| /family/parents, …/people, …/plan, …/children/:userId, …/chats/:threadId, …/memories | `FamilyParentsPage`, `FamilyPeoplePage`, `FamilyPlanPage`, `FamilyChildPage` | same names |
| /family/me, /family/help, /family/setup, …/:step | `FamilyMePage`, `FamilyHelpPage`, `FamilySetupPage` | same names |

## Addresses only the apps have

| Web address | iOS | Android |
| --- | --- | --- |
| /account-menu | account sheet | `AccountPage` |
| /compose/{channel,project,ticket}, /compose/clients-{contacts,list,channel,intro} | creation sheets, `ClientsComposePage` | `CreationPage`, `ContactsPage`, `AccountsPage`, `ClientSettingsPage` |
| /required-apps | `RequiredApps` | `RequiredAppsSheet` |
| /billing-hold | billing hold view | `BillingHoldPage` |

## Web only

| Web address | iOS | Android |
| --- | --- | --- |
| /login | native sign-in screens; the address is not an app screen. An organisation's own link (`sso_intent`) gets a screen that takes it to the browser (`sign-in/browser-entry.ts`) | same |
| /bootstrap (first account on a new server) | `FirstRunScreen`, while nobody is signed in (`mobile/src/core/sign-in/entrance.ts`) | same |
| /shared/:token, /team-archived, /newsletter/subscribe/:formId[/:outcome], /newsletter/unsubscribe/:token, /contact/:formId[/:outcome] | public pages: not claimed as app links, so they open in the browser. Archiving a team in the app needs no receipt page: `native-admin/ArchiveTeam.tsx` reads the receipt and the app says what became of it | same |
| /site-agent/embed/:publicId, /site-agent/sign-in/:publicId | for other websites; not an app screen | same |

## Links the server writes

154 literal paths and every literal `?query` path in `api/src`, `worker/src` and `packages/*/src` were resolved too.

| Link | Native |
| --- | --- |
| `/channels/:id?rootMessageId=` (channel inbox tool) | opens the conversation, as the web does; fixed here |
| `/threads?threadId=` (outcome job access block) | opens Threads, as the web does; fixed here |
| `/projects/:id?taskId=` (ticket made from an email) | becomes `/projects/:id?task=`: the overview opens the ticket's sheet over it, and closing the sheet leaves the overview. The web opens `?task=` on any project tab but ignores `taskId`, so this link shows it the overview only |
| `/projects/:id/settings?section=sources&source=` (board-source alert) | reads the source's board, then opens that board's Sources tab in its place, as the web does. Without `source` it opens the project's Boards section |
| `/finance/live/payables` (platform skill text) | missing on web and native: the path does not exist |

## What is still missing

Nothing on this list. What was here is done:

- A query field or value the screen's table does not list is dropped, as the web ignores it (`resolveAddress` in
  `presenter.ts`), so a known address no longer says it cannot be opened.
- `/calendar`, `/feedback` and `/browser-window` links open the app. The sections are in `mobile/variants/hosted-links.js`
  (Android intent filters), `packages/schemas/src/native-hosted-link.ts` (the parser) and
  `infrastructure/docker/native-links/{app,root}-aasa.json` (iOS); `mobile/src/core/app-links.test.ts` compares them. They
  work on a phone after the admin and website images are deployed with those files and a build with the new list is installed.
- `/browser-window/:sessionId` has a screen (table above). The address names only the browser, so an agent's window size is
  still changed from its conversation. The Mac app does not claim these links: it opens that page in a window of its own.
