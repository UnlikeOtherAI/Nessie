import { Suspense, type ComponentType, type ReactElement } from 'react'
import { createBrowserRouter, useLocation } from 'react-router-dom'
import { resolveRootLandingPath } from './facades/billing/checkout-return'
import { consumeDesktopPendingPath } from './lib/desktop'
import { readNativePendingPushPath } from './lib/native-shell'
import { usePhoneLayout } from './navigation/mobile-shell'
import { AdminShellLayout } from './layouts/AdminShellLayout'
import { RootLayout } from './layouts/RootLayout'
import { RedirectRoute } from './navigation/RedirectRoute'
import { KnowledgePageRedirect } from './navigation/KnowledgePageRedirect'
import { Skeleton, type SkeletonVariant } from './components/primitives/Skeleton'
import { BootstrapPage } from './pages/BootstrapPage'
import { ChannelsPage } from './pages/ChannelsPage'
import { ExternalAuthCompletionPage } from './pages/ExternalAuthCompletionPage'
import { LoginRoute } from './pages/LoginRoute'
import { NotFoundPage } from './pages/NotFoundPage'
import { RouteErrorPage } from './pages/RouteErrorPage'
import {
  AgentDetailPage,
  AgentListingPage,
  AgentPublishPage,
  AgentStorePage,
  AgentStoreReviewPage,
  PlatformSkillsPage,
  ToolFeedbackPage,
  AgentStoreSubmissionPage,
  AgentCommunicationPage,
  AgentCommunicationHistoryPage,
  AgentTodoDetailPage,
  AgentMailboxPage,
  AgentsPage,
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
  CompanyAccountPage,
  CompanyConnectionsPage,
  ComputersPage,
  ConnectedMailPage,
  CommsPage,
  CommsDashboardPage,
  CommsAccountsPage,
  CommsConnectMetaPage,
  CommsContactsPage,
  CommsContactDetailPage,
  CommsCustomerDetailPage,
  CommsBusinessesPage,
  CommsBusinessDetailPage,
  CommsCrmFieldsPage,
  CommsObjectsPage, CommsLocationsPage, CommsRecordDetailPage, CommsProfileModelPage,
  CommsCrmSettingsPage,
  CommsSavedRepliesPage,
  CommsNewsletterPage, CommsNewsletterCampaignPage, CommsNewsletterContentPage, NewsletterUnsubscribePage,
  ConnectionsPage,
  HubSpotSyncPage,
  DocumentWindowPage,
  ComputerDetailPage,
  ExecutorSessionPage,
  ExecutorSessionsPage,
  FeedbackPage,
  IntegrationPage,
  KeysPage,
  KnowledgeBasePage,
  ModelLevelsPage,
  ModelPricingPage,
  ModelsPage,
  ModelChoicesPage,
  ModelProfilesPage,
  NewAgentPage,
  NewsPage,
  NotificationsPage,
  OpsHealthPage,
  OrganizationPage,
  OrganizationPairedAgentDetailPage,
  OrganizationSecurityPage,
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
  ProjectView,
  ProjectsIndexPage,
  PushCredentialsPage,
  SearchPage,
  SecretsPage,
  SecurityPage,
  SessionDebugPage,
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
  ToolDetailPage,
  ToolsPage,
  TriggerDetailPage,
  UnreadMessagesPage,
  UsagePage,
  WorkflowDesignerPage,
  YourComputersPage,
} from './router-lazy-pages'

// Every route below is imported eagerly except the eight eager names above:
// the shell/layout roots, the auth gate (`LoginRoute`, `BootstrapPage`,
// `ExternalAuthCompletionPage`), the catch-all, the error screen
// (`RouteErrorPage`), and `ChannelsPage` — the
// first screen almost every session lands on. Everything else is behind
// `React.lazy` in `router-lazy-pages.ts`, so the entry chunk stops shipping
// the workflow designer, the agent designer, every settings tab and every
// governance page before a reader ever opens a channel
// (docs/plans/2026-09-05-admin-architecture-review/audit/05-pages-routing.md
// F1, audit/09-boundary-errors-tests.md F5). `lazyElement` is the one
// Suspense boundary: it lives here, not in `RootLayout`/`AdminShellLayout`,
// so a suspended screen still lands inside the same container the settle
// (docs/navigation/verification-and-settle.md §12) measures for its `h1`,
// and the fallback is the shared `Skeleton` so a loading chunk reads like a
// loading screen, never a jump in the push/pop motion (§3).
// The fallback is marked so the navigation e2e suite's "settled" wait can
// tell a loading chunk from a landed screen: the layer animation finishes
// before the chunk arrives, and a check that reads the screen at that moment
// would read the Skeleton (e2e/navigation/lib/freeze.mjs).
const routeLoading = (variant: SkeletonVariant): ReactElement => (
  <div data-route-loading="">
    <Skeleton variant={variant} />
  </div>
)

const lazyElement = (Component: ComponentType, variant: SkeletonVariant): ReactElement => (
  <Suspense fallback={routeLoading(variant)}>
    <Component />
  </Suspense>
)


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

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    // Eager, like the shell roots: it explains a lazy screen that failed to load.
    errorElement: <RouteErrorPage />,
    children: [
  {
    path: '/',
    element: <RootRouteRedirect />,
  },
  {
    path: '/bootstrap',
    element: <BootstrapPage />,
  },
  {
    path: '/login',
    element: <LoginRoute />,
  },
  {
    path: '/login/completing',
    element: <ExternalAuthCompletionPage />,
  },
  // A redirect has no stack screen; resolve the saved bookmark before mounting the shell.
  { path: '/knowledge-base/pages/:pageId', element: <KnowledgePageRedirect /> },
  {
    // A document in a window of its own: the desktop shell's double-tap
    // (lib/document-window.ts) points a new window here, and the route is
    // deliberately *outside* `AdminShellLayout` — a window holding one
    // document has no sidebar, no rail and no tab bar to render.
    path: '/documents/:spaceId/:pageId',
    element: lazyElement(DocumentWindowPage, 'detail'),
  },
  {
    // The page a newsletter's Unsubscribe link opens: a recipient, not a
    // signed-in person, so it stands outside the shell like a document window.
    path: '/newsletter/unsubscribe/:token',
    element: lazyElement(NewsletterUnsubscribePage, 'detail'),
  },
  {
    element: <AdminShellLayout />,
    children: [
      { path: '/threads', element: lazyElement(ThreadsPage, 'list') },
      { path: '/unread-messages', element: lazyElement(UnreadMessagesPage, 'list') },
      {
        // The Channels team stays mounted when a new-message sheet opens,
        // so wider layouts retain the source conversation beneath the composer.
        path: '/channels',
        element: <ChannelsPage />,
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
          { path: ':channelId/info' },
          { path: ':channelId/info/members' },
          { path: ':channelId/info/members/add' },
          { path: ':channelId' },
        ],
      },
      {
        path: '/projects',
        element: lazyElement(ProjectsIndexPage, 'list'),
      },
      {
        path: '/projects/directory',
        element: lazyElement(ProjectDirectoryPage, 'list'),
      },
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
      { path: '/comms/dashboard', element: lazyElement(CommsDashboardPage, 'detail') },

      { path: '/comms/inbox', element: lazyElement(CommsPage, 'feed') },
      { path: '/comms/conversations/:id', element: lazyElement(CommsPage, 'feed') },
      { path: '/comms/conversations/:id/client', element: lazyElement(CommsPage, 'detail') },
      { path: '/comms/accounts', element: lazyElement(CommsAccountsPage, 'list') },
      { path: '/comms/accounts/connect', element: lazyElement(CommsConnectMetaPage, 'detail') },
      { path: '/comms/accounts/:id', element: lazyElement(CommsAccountsPage, 'detail') },
      { path: '/comms/customers', element: lazyElement(CommsContactsPage, 'list') },
      { path: '/comms/customers/:contactId', element: lazyElement(CommsContactDetailPage, 'detail') },
      { path: '/comms/customers/:provider/:teamId/:recordId', element: lazyElement(CommsCustomerDetailPage, 'detail') },
      { path: '/comms/locations', element: lazyElement(CommsLocationsPage, 'list') },
      { path: '/comms/objects/:provider/:teamId', element: lazyElement(CommsObjectsPage, 'list') },
      { path: '/comms/objects/:provider/:teamId/:objectId', element: lazyElement(CommsObjectsPage, 'list') },
      { path: '/comms/records/:provider/:teamId/:objectId/:recordId', element: lazyElement(CommsRecordDetailPage, 'detail') },
      { path: '/comms/profile-model/:provider/:teamId', element: lazyElement(CommsProfileModelPage, 'detail') },
      { path: '/comms/businesses', element: lazyElement(CommsBusinessesPage, 'list') },
      { path: '/comms/businesses/:provider/:teamId/:recordId', element: lazyElement(CommsBusinessDetailPage, 'detail') },
      { path: '/comms/fields/:kind', element: lazyElement(CommsCrmFieldsPage, 'detail') },
      { path: '/comms/crm-settings', element: lazyElement(CommsCrmSettingsPage, 'detail') },
      { path: '/comms/saved-replies', element: lazyElement(CommsSavedRepliesPage, 'detail') },
      { path: '/comms/newsletter', element: lazyElement(CommsNewsletterPage, 'detail') },
      { path: '/comms/newsletter/campaigns/:campaignId', element: lazyElement(CommsNewsletterCampaignPage, 'detail') },
      { path: '/comms/newsletter/campaigns/:campaignId/content', element: lazyElement(CommsNewsletterContentPage, 'detail') },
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
      { path: '/admin/organisation', element: lazyElement(OrganizationPage, 'detail') },
      { path: '/admin/models', element: lazyElement(ModelsPage, 'list') },
      { path: '/admin/models/choices', element: lazyElement(ModelChoicesPage, 'detail') },
      { path: '/admin/models/profiles', element: lazyElement(ModelProfilesPage, 'detail') },
      { path: '/admin/connections', element: lazyElement(CompanyConnectionsPage, 'detail') },
      { path: '/admin/connections/:accountId', element: lazyElement(CompanyAccountPage, 'detail') },
      { path: '/admin/keys', element: lazyElement(KeysPage, 'list') },
      { path: '/admin/usage', element: lazyElement(UsagePage, 'detail') },
      { path: '/admin/billing', element: lazyElement(BillingPage, 'detail') },
      { path: '/admin/billing/cycles', element: lazyElement(BillingCyclesPage, 'detail') },
      { path: '/admin/billing/invoices', element: lazyElement(BillingInvoicesPage, 'detail') },
      { path: '/admin/security', element: lazyElement(OrganizationSecurityPage, 'list') },
      { path: '/admin/security/audit/:entryId', element: lazyElement(AuditEntryPage, 'detail') },
      {
        path: '/admin/security/programs/:credentialId',
        element: lazyElement(OrganizationPairedAgentDetailPage, 'detail'),
      },
      // Advanced — folded shut, for owners and instance operators.
      { path: '/admin/advanced/tools', element: lazyElement(ToolsPage, 'list') },
      { path: '/admin/advanced/tools/:toolId', element: lazyElement(ToolDetailPage, 'detail') },
      { path: '/admin/advanced/access-rules', element: lazyElement(PolicyPage, 'detail') },
      { path: '/admin/advanced/announcements', element: lazyElement(AnnouncementsPage, 'detail') },
      { path: '/admin/advanced/pricing', element: lazyElement(ModelPricingPage, 'detail') },
      { path: '/admin/advanced/model-levels', element: lazyElement(ModelLevelsPage, 'detail') },
      { path: '/admin/advanced/telemetry', element: lazyElement(TelemetryPage, 'detail') },
      { path: '/admin/advanced/skills', element: lazyElement(PlatformSkillsPage, 'list') },
      { path: '/admin/advanced/skills/:skillId', element: lazyElement(PlatformSkillsPage, 'detail') },
      { path: '/admin/advanced/skills/:skillId/pages/:pageId', element: lazyElement(PlatformSkillsPage, 'detail') },
      { path: '/admin/advanced/health', element: lazyElement(OpsHealthPage, 'detail') },
      { path: '/admin/advanced/tool-feedback', element: lazyElement(ToolFeedbackPage, 'list') },
      { path: '/admin/advanced/tool-feedback/:reportId', element: lazyElement(ToolFeedbackPage, 'detail') },
      { path: '/admin/advanced/agent-store-review', element: lazyElement(AgentStoreReviewPage, 'list') },
      {
        path: '/admin/advanced/agent-store-review/:versionId',
        element: lazyElement(AgentStoreSubmissionPage, 'detail'),
      },
      { path: '/admin/advanced/push', element: lazyElement(PushCredentialsPage, 'list') },
      { path: '/admin/advanced/debug', element: lazyElement(SessionDebugPage, 'detail') },

      // Personal settings reuse the same pages within the Admin sidebar.
      { path: '/admin/personal/profile', element: lazyElement(SettingsProfilePage, 'detail') },
      { path: '/admin/personal/notifications', element: lazyElement(NotificationsPage, 'detail') },
      { path: '/admin/personal/appearance', element: lazyElement(AppearancePage, 'detail') },
      { path: '/admin/personal/status', element: lazyElement(StatusesPage, 'list') },
      { path: '/admin/personal/status/:statusId', element: lazyElement(StatusDetailPage, 'detail') },
      { path: '/admin/personal/google', element: lazyElement(GooglePage, 'detail') },
      { path: '/admin/personal/google/:accountId', element: lazyElement(GoogleAccountPage, 'detail') },
      { path: '/admin/personal/hubspot', element: lazyElement(HubSpotSyncPage, 'detail') },
      { path: '/admin/personal/accounts', element: lazyElement(ConnectionsPage, 'list') },
      { path: '/admin/personal/accounts/:accountId', element: lazyElement(PersonalAccountPage, 'detail') },
      { path: '/admin/personal/computers', element: lazyElement(YourComputersPage, 'list') },
      { path: '/admin/personal/keys', element: lazyElement(SecretsPage, 'list') },
      { path: '/admin/personal/usage', element: lazyElement(PersonalUsagePage, 'detail') },
      { path: '/admin/personal/security', element: lazyElement(SecurityPage, 'detail') },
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
      { path: '/settings/hubspot', element: lazyElement(HubSpotSyncPage, 'detail') },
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
    ],
  },
  {
    path: '*',
    element: <NotFoundPage />,
  },
    ],
  },
])
