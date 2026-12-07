import { createClientsRoutes } from './router-clients-routes'
import { createPublicRoutes } from './router-public-routes'
import { createFamilyRoutes } from './family/shell/routes'
import { FamilyShellLayout } from './family/shell/FamilyShellLayout'
import { Suspense, useEffect, type ComponentType, type ReactElement, type ReactNode } from 'react'
import { createBrowserRouter, useLocation } from 'react-router-dom'
import { resolveRootLandingPath } from './facades/billing/checkout-return'
import { preloadWhenIdle } from './hooks/lazy-doorway'
import { consumeDesktopPendingPath } from './lib/desktop'
import { readNativePendingPushPath } from './lib/native-shell'
import { usePhoneLayout } from './navigation/mobile-shell'
import { AdminShellLayout } from './layouts/AdminShellLayout'
import { RootLayout } from './layouts/RootLayout'
import { RedirectRoute } from './navigation/RedirectRoute'
import { KnowledgePageRedirect } from './navigation/KnowledgePageRedirect'
import type { SkeletonVariant } from './components/primitives/Skeleton'
import { RouteLoading } from './components/shared/RouteLoading'
import { SuperAdminRoute } from './components/shared/SuperAdminRoute'
import { BootstrapPage } from './pages/BootstrapPage'
import { LoginRoute } from './pages/LoginRoute'
import { NotFoundPage } from './pages/NotFoundPage'
import { RouteErrorPage } from './pages/RouteErrorPage'
import {
  AgentDetailPage,
  AgentListingPage,
  AgentPublishPage,
  AgentStorePage,
  AgentStoreReviewPage,
  AgentTemplateAgentPage,
  AgentTemplatePage,
  AgentTemplatesPage,
  PlatformSkillsPage,
  ToolFeedbackPage,
  AgentStoreSubmissionPage,
  SafeguardingCasePage,
  SafeguardingPage,
  SupervisedConversationsPage,
  AgentCommunicationPage,
  AgentCommunicationHistoryPage,
  AgentTodoDetailPage,
  AgentMailboxPage,
  AgentsPage,
  SiteAgentsPage,
  NewSiteAgentPage,
  SiteAgentDetailPage,
  AlertsPage,
  AnnouncementsPage,
  AppDetailPage,
  AppearancePage,
  AppsPage,
  AuditEntryPage,
  AutomationsPage,
  BillingPage,
  BillingCyclesPage,
  BillingInvoicesPage,
  BoardSettingsPage,
  ChannelConversationComposePage,
  ChannelsPage,
  CompanyAccountPage,
  CompanyConnectionsPage,
  ComputersPage,
  ConnectedMailPage,
  ConnectionsPage,
  ComputerDetailPage,
  DevComputerPage,
  DevHomePage,
  DevDashboardPage,
  DevCiPage,
  FinancePage,
  StaffPayrollPage, PayrollImportPage, PayrollTimePage,
  FinanceSettingsPage,
  DevSessionPage,
  TablePage,
  TableRowPage,
  TablesDeletedPage,
  TablesImportPage,
  TablesPage,
  ExecutorSessionPage,
  ExecutorSessionsPage,
  FeedbackPage,
  IntegrationPage,
  KeysPage,
  KnowledgeBasePage,
  ModelPricingPage,
  ModelsPage,
  ModelProfilesPage,
  SuperModelsPage,
  NewAgentPage,
  NewsPage,
  NotificationsPage,
  OpsHealthPage,
  OrganizationPage,
  EnterprisePage,
  AdminSecurityPage,
  OrganizationPairedAgentDetailPage,
  PersonalSecurityRedirect,
  OverviewPage,
  PairedAgentDetailPage,
  PeoplePage,
  GooglePage,
  GoogleAccountPage,
  PersonalAccountPage,
  PersonalUsagePage,
  PolicyPage,
  ProjectDashboardPage,
  ProjectDirectoryPage,
  SharedBoardPage,
  ProjectView,
  ProjectsIndexPage,
  PushCredentialsPage,
  SearchPage,
  SecretsPage,
  SecurityPage,
  SessionDebugPage,
  SuperUsersPage,
  CloudBrowserSettingsPage,
  SettingsProfilePage,
  StatusDetailPage,
  StatusesPage,
  TaskSetCreatePage,
  TaskSetDetailPage,
  TeamPage,
  SmsNumbersPage, SmsNumberPage,
  SmsAddNumberPage, SmsApplicationPage, SmsTeamNumberPage,
  EmailAddressesPage, AddEmailAddressPage, EmailAddressAccountPage,
  TeamsPage,
  TelemetryPage,
  ThreadsPage,
  TeamCalendarPage,
  ToolDetailPage,
  ToolsPage,
  TriggerDetailPage,
  UnreadMessagesPage,
  UsagePage,
  WorkflowDesignerPage,
  YourComputersPage,
  preloadChannelsPage,
} from './router-lazy-pages'

// Every screen below loads on demand. The names imported eagerly above are
// what a session needs before, or instead of, a screen: the shell and layout
// roots (`RootLayout`, `AdminShellLayout`, `FamilyShellLayout`), the auth gate
// (`LoginRoute`, `BootstrapPage`; the provider callback completes on
// `LoginRoute` itself), the catch-all (`NotFoundPage`) and the error screen
// (`RouteErrorPage`, which is what a screen that failed to load shows).
// Everything else is behind `React.lazy` in `router-lazy-pages.ts`, so the
// first download stops shipping the conversation, the workflow designer, the
// agent designer, every settings tab and every governance page before a
// reader opens one (docs/standards/admin/first-load.md;
// docs/plans/2026-09-05-admin-architecture-review/audit/05-pages-routing.md
// F1, audit/09-boundary-errors-tests.md F5).
//
// The conversation screen (`ChannelsPage`) is lazy too, but it is where almost
// every session lands, so its code is asked for ahead of its route
// (`preloadChannelsPage`): by `main.tsx` when the document opens in Channels,
// by `ConversationCodeWhenIdle` below from every other work screen, and by a
// prewarmed navigation into Channels (`navigation/prewarm.ts`). Code that has
// arrived renders without this boundary's fallback.
//
// `suspended` is the one Suspense boundary: it lives here, not in
// `RootLayout`/`AdminShellLayout`, so a suspended screen still lands inside
// the same container the settle
// (docs/navigation/verification-and-settle.md §12) measures for its `h1`,
// and the fallback is the shared `Skeleton` so a loading chunk reads like a
// loading screen, never a jump in the push/pop motion (§3).
// The fallback is marked so the navigation e2e suite's "settled" wait can
// tell a loading chunk from a landed screen: the layer animation finishes
// before the chunk arrives, and a check that reads the screen at that moment
// would read the Skeleton (e2e/navigation/lib/freeze.mjs).
const routeLoading = (variant: SkeletonVariant): ReactElement => <RouteLoading variant={variant} />

// `beside` mounts with the screen, so only once the screen's code has arrived.
// The public pages and a family team's screens take the boundary alone: none
// of them leads to the conversation screen.
const suspended = (Component: ComponentType, variant: SkeletonVariant, beside: ReactNode = null): ReactElement => (
  <Suspense fallback={routeLoading(variant)}>
    <Component />
    {beside}
  </Suspense>
)

// A work screen is up, so the next thing most people open is a conversation:
// its code loads once the browser is idle, and entering chat from another
// section does not wait for it.
const ConversationCodeWhenIdle = () => {
  useEffect(() => {
    preloadWhenIdle({ preload: preloadChannelsPage })
  }, [])
  return null
}

const lazyElement = (Component: ComponentType, variant: SkeletonVariant, superAdminOnly = false): ReactElement => {
  const page = suspended(Component, variant, <ConversationCodeWhenIdle />)
  return superAdminOnly ? <SuperAdminRoute>{page}</SuperAdminRoute> : page
}


const RootRouteRedirect = () => {
  const { search } = useLocation()
  // The native shell injects a tapped notification route before this SPA
  // starts. Resolve it here, rather than first redirecting to /channels and
  // replacing the notification destination with the default conversation.
  return (
    <RedirectRoute
      to={resolveRootLandingPath(search, readNativePendingPushPath() ?? consumeDesktopPendingPath())}
    />
  )
}

// `/admin`, `/settings` and `/comms` are list roots (docs/navigation/overview.md §1): on
// a phone the section's list is the page, which the shell draws in place of
// this route's element; a wider layout pins that list beside the detail
// column, so the route forwards to the list's first page.
const ContextualListRoute = ({ to }: { to: string }) => {
  const phoneLayout = usePhoneLayout()
  return phoneLayout ? null : <RedirectRoute to={to} />
}

export const createAppRouter = (basename = '/') => createBrowserRouter([
  {
    element: <RootLayout />,
    // Eager, like the shell roots: it explains a lazy screen that failed to load.
    errorElement: <RouteErrorPage />,
    children: [
  { path: '/', element: <RootRouteRedirect /> },
  { path: '/bootstrap', element: <BootstrapPage /> },
  { path: '/login', element: <LoginRoute /> },
  ...createPublicRoutes(suspended),
  // A redirect has no stack screen; resolve the saved bookmark before mounting the shell.
  { path: '/knowledge-base/pages/:pageId', element: <KnowledgePageRedirect /> },
  {
    element: <AdminShellLayout />,
    children: [
      { path: '/threads', element: lazyElement(ThreadsPage, 'list') },
      { path: '/unread-messages', element: lazyElement(UnreadMessagesPage, 'list') },
      { path: '/calendar', element: lazyElement(TeamCalendarPage, 'detail') },
      {
        // The Channels team stays mounted when a new-message sheet opens,
        // so wider layouts retain the source conversation beneath the composer.
        path: '/channels',
        element: lazyElement(ChannelsPage, 'feed'),
        children: [
          { index: true },
          {
            path: 'new',
            element: lazyElement(ChannelConversationComposePage, 'list'),
          },
          {
            // Reply-thread panel (#233): deep-linkable third pane; Back closes it.
            path: ':channelId/threads/:threadId/replies/:rootMessageId',
          },
          {
            // A presented dashboard is a sibling workspace panel, never a modal.
            path: ':channelId/threads/:threadId/dashboards/:dashboardId',
          },
          {
            // One conversation with the room's agent: a second, isolated
            // thread in the same channel (docs/plans/2026-09-08-agent-conversations.md).
            // Listed after the two panels that hang off a thread, so those keep
            // their more specific rows.
            path: ':channelId/threads/:threadId',
          },
          {
            // An agent tool opened from a conversation's Details. The rail
            // beside a wide conversation keeps its choice in component state;
            // a single-column layout has no rail and pushes a real screen, so
            // Back and a deep link both resolve.
            path: ':channelId/tools/:toolId',
          },
          // A conversation's Details are routes, not a transient popup: phone
          // Back, notification deep links and every layout resolve the same
          // hierarchy. `/info` is Details (its sections are `?section=`),
          // `/info/members` its People section, `/add` a screen over People.
          { path: ':channelId/threads/:threadId/info' },
          { path: ':channelId/threads/:threadId/info/members' },
          { path: ':channelId/threads/:threadId/info/members/add' },
          { path: ':channelId/search' },
          { path: ':channelId/info' },
          { path: ':channelId/info/members' },
          { path: ':channelId/info/members/add' },
          { path: ':channelId' },
        ],
      },
      { path: '/projects', element: lazyElement(ProjectsIndexPage, 'list') },
      { path: '/finance', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/me', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/me/receipts/new', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/me/receipts/:submissionId', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/payroll', element: lazyElement(StaffPayrollPage, 'list') },
      { path: '/finance/live/payroll/runs/new', element: lazyElement(StaffPayrollPage, 'detail') },
      { path: '/finance/live/payroll/runs/:runId', element: lazyElement(StaffPayrollPage, 'detail') },
      { path: '/finance/live/payroll/runs/:runId/correct', element: lazyElement(StaffPayrollPage, 'detail') },
      { path: '/finance/live/payroll/runs/:runId/people/:workerId', element: lazyElement(StaffPayrollPage, 'detail') },
      { path: '/finance/live/payroll/runs/:runId/import', element: lazyElement(PayrollImportPage, 'detail') },
      { path: '/finance/live/payroll/people', element: lazyElement(StaffPayrollPage, 'list') },
      { path: '/finance/live/payroll/people/new', element: lazyElement(StaffPayrollPage, 'detail') },
      { path: '/finance/live/payroll/people/import', element: lazyElement(PayrollImportPage, 'detail') },
      { path: '/finance/live/payroll/people/:workerId', element: lazyElement(StaffPayrollPage, 'detail') },
      { path: '/finance/live/payroll/payslips/:payslipId', element: lazyElement(StaffPayrollPage, 'detail') },
      { path: '/finance/live/payroll/time', element: lazyElement(PayrollTimePage, 'list') },
      { path: '/finance/live/clients', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/clients/:provider/:teamId/:bindingId/:objectId/:recordId',
        element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/drafts', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/cash/suppliers/bills', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/cash/:cashArea/edit/:cashAction', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/cash/:cashArea/:cashRecordId/edit/:cashAction', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/cash/:cashArea', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/cash/:cashArea/:cashRecordId', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/month-end', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/general-ledger', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/general-ledger/:ledgerArea', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/general-ledger/accounts/new', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/general-ledger/journals/:journalId', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/drafts/:draftId', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/issuer', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/invoices', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/invoices/preparations', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/invoices/preparations/:preparationId', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/invoices/:documentId', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/credits', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/credits/preparations', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/credits/preparations/:preparationId', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/credits/:documentId', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/settlements', element: lazyElement(FinancePage, 'list') },
      { path: '/finance/live/settlements/:settlementId', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/live/*', element: lazyElement(FinancePage, 'detail') },
      { path: '/finance/:screen', element: lazyElement(FinancePage, 'detail') },
      // DevSidebarNav lists coding work on the computers the reader can reach.
      { path: '/dev/computers/:executorId', element: lazyElement(DevComputerPage, 'detail') },
      { path: '/dev/failing-ci', element: lazyElement(DevCiPage, 'detail') },
      { path: '/dev/dashboard', element: lazyElement(DevDashboardPage, 'detail') },
      { path: '/dev', element: lazyElement(DevHomePage, 'list') },
      { path: '/dev/:executorId/:sessionId', element: lazyElement(DevSessionPage, 'detail') },
      // Tables, a page of Docs: the team's at /knowledge-base/tables, a
      // project's in that project's Docs (navigation/tables-surfaces.ts).
      { path: '/knowledge-base/tables', element: lazyElement(TablesPage, 'list') },
      { path: '/knowledge-base/tables/import', element: lazyElement(TablesImportPage, 'detail') },
      { path: '/knowledge-base/tables/deleted', element: lazyElement(TablesDeletedPage, 'list') },
      { path: '/knowledge-base/tables/:tableId', element: lazyElement(TablePage, 'detail') },
      { path: '/knowledge-base/tables/:tableId/rows/:rowId', element: lazyElement(TableRowPage, 'detail') },
      { path: '/projects/:projectId/docs/tables', element: lazyElement(TablesPage, 'list') },
      { path: '/projects/:projectId/docs/tables/import', element: lazyElement(TablesImportPage, 'detail') },
      { path: '/projects/:projectId/docs/tables/:tableId', element: lazyElement(TablePage, 'detail') },
      { path: '/projects/:projectId/docs/tables/:tableId/rows/:rowId', element: lazyElement(TableRowPage, 'detail') },
      { path: '/projects/shared-boards/:shareId', element: lazyElement(SharedBoardPage, 'detail') },
      { path: '/projects/directory', element: lazyElement(ProjectDirectoryPage, 'list') },
      {
        path: '/projects/:projectId',
        element: lazyElement(ProjectView, 'board'),
      },
      {
        path: '/projects/:projectId/board',
        element: lazyElement(ProjectView, 'board'),
      },
      {
        path: '/projects/:projectId/boards/:boardId/settings',
        element: lazyElement(BoardSettingsPage, 'detail'),
      },
      {
        path: '/projects/:projectId/backlog',
        element: lazyElement(ProjectView, 'board'),
      },
      {
        path: '/projects/:projectId/insights',
        element: lazyElement(ProjectView, 'board'),
      },
      {
        path: '/projects/:projectId/docs',
        element: lazyElement(ProjectView, 'board'),
      },
      {
        path: '/projects/:projectId/settings',
        element: lazyElement(ProjectView, 'board'),
      },
      {
        path: '/projects/:projectId/dashboards',
        element: lazyElement(ProjectView, 'board'),
      },
      {
        // One dashboard, full screen — its own page rather than a project tab,
        // because it is what the Overview's live tiles open into and it takes
        // the whole surface.
        path: '/projects/:projectId/dashboards/:dashboardId',
        element: lazyElement(ProjectDashboardPage, 'board'),
      },
      {
        path: '/projects/:projectId/dashboards/:dashboardId/designer',
        element: lazyElement(ProjectDashboardPage, 'board'),
      },
      {
        path: '/projects/:projectId/dashboards/:dashboardId/designer/replies/:rootMessageId',
        element: lazyElement(ProjectDashboardPage, 'board'),
      },
      {
        path: '/projects/:projectId/dashboards/:dashboardId/designer/tools/:toolId',
        element: lazyElement(ProjectDashboardPage, 'board'),
      },
      { path: '/knowledge-base', element: lazyElement(KnowledgeBasePage, 'list') },
      { path: '/knowledge-base/latest', element: lazyElement(KnowledgeBasePage, 'list') },
      { path: '/knowledge-base/shared-with-me', element: lazyElement(KnowledgeBasePage, 'list') },
      { path: '/knowledge-base/agents', element: lazyElement(KnowledgeBasePage, 'list') },
      { path: '/knowledge-base/agents/:agentId', element: lazyElement(KnowledgeBasePage, 'list') },
      { path: '/knowledge-base/spaces/:spaceId', element: lazyElement(KnowledgeBasePage, 'list') },
      { path: '/knowledge-base/spaces/:spaceId/items/*', element: lazyElement(KnowledgeBasePage, 'list') },
      { path: '/knowledge-base/agents/:agentId/items/*', element: lazyElement(KnowledgeBasePage, 'list') },
      { path: '/projects/:projectId/docs/spaces/:spaceId', element: lazyElement(ProjectView, 'board') },
      { path: '/projects/:projectId/docs/spaces/:spaceId/items/*', element: lazyElement(ProjectView, 'board') },
      { path: '/knowledge-base/views/:productView', element: lazyElement(KnowledgeBasePage, 'list') },
      // ── Communication ────────────────────────────────────────────────────
      { path: '/comms', element: <ContextualListRoute to="/comms/dashboard" /> },
      ...createClientsRoutes(lazyElement),
      { path: '/mail', element: lazyElement(ConnectedMailPage, 'feed') },
      { path: '/mail/:source/:accountId', element: lazyElement(ConnectedMailPage, 'feed') },
      {
        path: '/mail/:source/:accountId/threads/:threadId',
        element: lazyElement(ConnectedMailPage, 'feed'),
      },
      { path: '/mail/:source/:accountId/compose', element: lazyElement(ConnectedMailPage, 'feed') },

      // ── Admin: the rail's section ─────────────────────────────────────────
      { path: '/admin', element: <ContextualListRoute to="/admin/agents" /> },
      // Agents — everyone's first group: agents, apps, computers, automations.
      { path: '/admin/agents', element: lazyElement(AgentsPage, 'list') },
      { path: '/admin/site-agents', element: lazyElement(SiteAgentsPage, 'list') },
      { path: '/admin/site-agents/new', element: lazyElement(NewSiteAgentPage, 'detail') },
      { path: '/admin/site-agents/:installationId', element: lazyElement(SiteAgentDetailPage, 'detail') },
      { path: '/admin/agents/new', element: lazyElement(NewAgentPage, 'detail') },
      { path: '/admin/agents/:agentId/todos/:todoId', element: lazyElement(AgentTodoDetailPage, 'detail') },
      { path: '/admin/agents/:agentId/todo-templates/:templateId', element: lazyElement(AgentTodoDetailPage, 'detail') },
      { path: '/admin/agents/:agentId/publish', element: lazyElement(AgentPublishPage, 'detail') },
      { path: '/admin/agents/:agentId', element: lazyElement(AgentDetailPage, 'detail') },
      { path: '/admin/agents/:agentId/communications', element: lazyElement(AgentCommunicationHistoryPage, 'feed') },
      { path: '/admin/agents/:agentId/communications/:communicationId', element: lazyElement(AgentCommunicationPage, 'feed') },
      { path: '/admin/agents/:agentId/mailbox', element: lazyElement(AgentMailboxPage, 'feed') },
      { path: '/admin/agent-store', element: lazyElement(AgentStorePage, 'board') },
      { path: '/admin/agent-store/:slug', element: lazyElement(AgentListingPage, 'detail') },
      { path: '/admin/apps', element: lazyElement(AppsPage, 'board') },
      { path: '/admin/apps/:slug', element: lazyElement(AppDetailPage, 'detail') },
      { path: '/admin/apps/integrations/:slug', element: lazyElement(IntegrationPage, 'detail') },
      { path: '/admin/computers', element: lazyElement(ComputersPage, 'list') },
      { path: '/admin/computers/sessions', element: lazyElement(ExecutorSessionsPage, 'detail') },
      { path: '/admin/computers/:executorId', element: lazyElement(ComputerDetailPage, 'detail') },
      {
        path: '/admin/computers/:executorId/sessions/:sessionId',
        element: lazyElement(ExecutorSessionPage, 'detail'),
      },
      { path: '/admin/automations', element: lazyElement(AutomationsPage, 'list') },
      {
        path: '/admin/automations/triggers/:triggerId',
        element: lazyElement(TriggerDetailPage, 'detail'),
      },
      {
        path: '/admin/automations/batch-jobs/new',
        element: lazyElement(TaskSetCreatePage, 'detail'),
      },
      {
        path: '/admin/automations/batch-jobs/:taskSetId',
        element: lazyElement(TaskSetDetailPage, 'detail'),
      },
      {
        path: '/admin/automations/workflows/designer',
        element: lazyElement(WorkflowDesignerPage, 'detail'),
      },
      {
        path: '/admin/automations/workflows/designer/:workflowTemplateId',
        element: lazyElement(WorkflowDesignerPage, 'detail'),
      },
      // Organisation — the organisation's administration.
      { path: '/admin/overview', element: lazyElement(OverviewPage, 'list') },
      { path: '/admin/people', element: lazyElement(PeoplePage, 'list') },
      // A supervised member's conversations, where a supervisor's alert opens.
      { path: '/admin/people/:userId/conversations', element: lazyElement(SupervisedConversationsPage, 'detail') },
      { path: '/admin/teams', element: lazyElement(TeamsPage, 'list') },
      { path: '/admin/teams/:teamId', element: lazyElement(TeamPage, 'detail') },
      { path: '/admin/phone-numbers', element: lazyElement(SmsNumbersPage, 'list') },
      { path: '/admin/phone-numbers/new', element: lazyElement(SmsAddNumberPage, 'detail') },
      { path: '/admin/phone-numbers/applications/:applicationId', element: lazyElement(SmsApplicationPage, 'detail') },
      { path: '/admin/phone-numbers/:numberId', element: lazyElement(SmsNumberPage, 'detail') },
      { path: '/admin/teams/:teamId/phone-numbers/:numberId', element: lazyElement(SmsTeamNumberPage, 'detail') },
      { path: '/admin/email-addresses', element: lazyElement(EmailAddressesPage, 'list') },
      { path: '/admin/email-addresses/new', element: lazyElement(AddEmailAddressPage, 'detail') },
      { path: '/admin/email-addresses/:accountId', element: lazyElement(EmailAddressAccountPage, 'detail') },
      { path: '/admin/enterprise', element: lazyElement(EnterprisePage, 'detail') },
      { path: '/admin/organisation', element: lazyElement(OrganizationPage, 'detail') },
      { path: '/admin/models', element: lazyElement(ModelsPage, 'list') },
      { path: '/admin/connections', element: lazyElement(CompanyConnectionsPage, 'detail') },
      { path: '/admin/connections/:accountId', element: lazyElement(CompanyAccountPage, 'detail') },
      { path: '/admin/keys', element: lazyElement(KeysPage, 'list') },
      { path: '/admin/usage', element: lazyElement(UsagePage, 'detail') },
      { path: '/admin/finance', element: lazyElement(FinanceSettingsPage, 'detail') },
      { path: '/admin/billing', element: lazyElement(BillingPage, 'detail') },
      { path: '/admin/billing/cycles', element: lazyElement(BillingCyclesPage, 'detail') },
      { path: '/admin/billing/invoices', element: lazyElement(BillingInvoicesPage, 'detail') },
      { path: '/admin/security', element: lazyElement(AdminSecurityPage, 'list') },
      { path: '/admin/security/audit/:entryId', element: lazyElement(AuditEntryPage, 'detail') },
      {
        path: '/admin/security/programs/:credentialId',
        element: lazyElement(OrganizationPairedAgentDetailPage, 'detail'),
      },
      // Advanced — folded shut, for owners and instance operators.
      { path: '/admin/advanced/tools', element: lazyElement(ToolsPage, 'list') },
      { path: '/admin/advanced/tools/:toolId', element: lazyElement(ToolDetailPage, 'detail') },
      { path: '/admin/advanced/browsers', element: lazyElement(CloudBrowserSettingsPage, 'list', true) },
      { path: '/admin/advanced/super-users', element: lazyElement(SuperUsersPage, 'list', true) },
      { path: '/admin/advanced/access-rules', element: lazyElement(PolicyPage, 'detail', true) },
      { path: '/admin/advanced/announcements', element: lazyElement(AnnouncementsPage, 'detail', true) },
      { path: '/admin/advanced/pricing', element: lazyElement(ModelPricingPage, 'detail', true) },
      { path: '/admin/advanced/models', element: lazyElement(SuperModelsPage, 'detail', true) },
      { path: '/admin/advanced/model-profiles', element: lazyElement(ModelProfilesPage, 'detail', true) },
      { path: '/admin/advanced/telemetry', element: lazyElement(TelemetryPage, 'detail', true) },
      { path: '/admin/advanced/skills', element: lazyElement(PlatformSkillsPage, 'list', true) },
      { path: '/admin/advanced/skills/:skillId', element: lazyElement(PlatformSkillsPage, 'detail', true) },
      { path: '/admin/advanced/skills/:skillId/pages/:pageId', element: lazyElement(PlatformSkillsPage, 'detail', true) },
      { path: '/admin/advanced/health', element: lazyElement(OpsHealthPage, 'detail', true) },
      { path: '/admin/advanced/tool-feedback', element: lazyElement(ToolFeedbackPage, 'list', true) },
      { path: '/admin/advanced/tool-feedback/:reportId', element: lazyElement(ToolFeedbackPage, 'detail', true) },
      { path: '/admin/advanced/agent-store-review', element: lazyElement(AgentStoreReviewPage, 'list', true) },
      {
        path: '/admin/advanced/agent-store-review/:versionId',
        element: lazyElement(AgentStoreSubmissionPage, 'detail', true),
      },
      // Safeguarding cases: super users who also hold the safeguarding flag.
      { path: '/admin/advanced/safeguarding', element: lazyElement(SafeguardingPage, 'list', true) },
      { path: '/admin/advanced/safeguarding/:caseId', element: lazyElement(SafeguardingCasePage, 'detail', true) },
      { path: '/admin/advanced/agent-templates', element: lazyElement(AgentTemplatesPage, 'list', true) },
      { path: '/admin/advanced/agent-templates/:key', element: lazyElement(AgentTemplatePage, 'detail', true) },
      {
        path: '/admin/advanced/agent-templates/:key/add-agent',
        element: lazyElement(AgentTemplateAgentPage, 'detail', true),
      },
      {
        path: '/admin/advanced/agent-templates/:key/agents/:memberId',
        element: lazyElement(AgentTemplateAgentPage, 'detail', true),
      },
      { path: '/admin/advanced/push', element: lazyElement(PushCredentialsPage, 'list', true) },
      { path: '/admin/advanced/debug', element: lazyElement(SessionDebugPage, 'detail', true) },

      // Personal settings reuse the same pages within the Admin sidebar.
      { path: '/admin/personal/profile', element: lazyElement(SettingsProfilePage, 'detail') },
      { path: '/admin/personal/notifications', element: lazyElement(NotificationsPage, 'detail') },
      { path: '/admin/personal/appearance', element: lazyElement(AppearancePage, 'detail') },
      { path: '/admin/personal/status', element: lazyElement(StatusesPage, 'list') },
      { path: '/admin/personal/status/:statusId', element: lazyElement(StatusDetailPage, 'detail') },
      { path: '/admin/personal/google', element: lazyElement(GooglePage, 'detail') },
      { path: '/admin/personal/google/:accountId', element: lazyElement(GoogleAccountPage, 'detail') },
      { path: '/admin/personal/hubspot', element: <RedirectRoute to="/admin/apps" /> },
      { path: '/admin/personal/accounts', element: lazyElement(ConnectionsPage, 'list') },
      { path: '/admin/personal/accounts/:accountId', element: lazyElement(PersonalAccountPage, 'detail') },
      { path: '/admin/personal/computers', element: lazyElement(YourComputersPage, 'list') },
      { path: '/admin/personal/keys', element: lazyElement(SecretsPage, 'list') },
      { path: '/admin/personal/usage', element: lazyElement(PersonalUsagePage, 'detail') },
      { path: '/admin/personal/security', element: lazyElement(PersonalSecurityRedirect, 'detail') },
      {
        path: '/admin/personal/security/programs/:credentialId',
        element: lazyElement(PairedAgentDetailPage, 'detail'),
      },
      // The avatar menu opens only Your settings.
      { path: '/settings', element: <ContextualListRoute to="/settings/profile" /> },
      { path: '/settings/profile', element: lazyElement(SettingsProfilePage, 'detail') },
      { path: '/settings/notifications', element: lazyElement(NotificationsPage, 'detail') },
      { path: '/settings/appearance', element: lazyElement(AppearancePage, 'detail') },
      { path: '/settings/status', element: lazyElement(StatusesPage, 'list') },
      { path: '/settings/status/:statusId', element: lazyElement(StatusDetailPage, 'detail') },
      { path: '/settings/google', element: lazyElement(GooglePage, 'detail') },
      { path: '/settings/google/:accountId', element: lazyElement(GoogleAccountPage, 'detail') },
      { path: '/settings/hubspot', element: <RedirectRoute to="/admin/apps" /> },
      { path: '/settings/accounts', element: lazyElement(ConnectionsPage, 'list') },
      { path: '/settings/accounts/:accountId', element: lazyElement(PersonalAccountPage, 'detail') },
      { path: '/settings/computers', element: lazyElement(YourComputersPage, 'list') },
      { path: '/settings/keys', element: lazyElement(SecretsPage, 'list') },
      { path: '/settings/usage', element: lazyElement(PersonalUsagePage, 'detail') },
      { path: '/settings/security', element: lazyElement(SecurityPage, 'detail') },
      {
        path: '/settings/security/programs/:credentialId',
        element: lazyElement(PairedAgentDetailPage, 'detail'),
      },

      {
        path: '/alerts',
        element: lazyElement(AlertsPage, 'list'),
      },
      { path: '/news', element: lazyElement(NewsPage, 'list') },
      {
        path: '/search',
        element: lazyElement(SearchPage, 'list'),
      },
      {
        path: '/feedback',
        element: lazyElement(FeedbackPage, 'detail'),
      },
      // A family team's frame and sections (family/shell, docs/navigation/overview.md).
      { element: <FamilyShellLayout />, children: [...createFamilyRoutes(suspended)] },
    ],
  },
  {
    path: '*',
    element: <NotFoundPage />,
  },
    ],
  },
], { basename })
