import type { ComponentType } from 'react'
import { lazyModule } from './hooks/lazy-doorway'
import { registerConversationScreenCode } from './navigation/screen-code'

// Route components get their inputs from the router and take no required props.
const lazy = (load: () => Promise<{ default: ComponentType }>) => lazyModule(load)

// The conversation screen is where almost every session lands, and it used to
// be part of the first download for that reason. It loads on demand like every
// other screen (docs/standards/admin/first-load.md), so its code is asked for
// early instead, through `preloadChannelsPage`: by `main.tsx` before the
// language loads when the document opens in Channels, by a work screen once it
// is up and the browser is idle (`router.tsx`), and by a prewarmed navigation
// into Channels (`navigation/prewarm.ts`, through `navigation/screen-code.ts`).
// Code that has arrived renders without the route's skeleton (`earlyLoad`).
export const ChannelsPage = lazy(() =>
  import('./pages/ChannelsPage').then((m) => ({ default: m.ChannelsPage })))
/** Start downloading the conversation screen. The one way to ask for it early. */
export const preloadChannelsPage = ChannelsPage.preload
registerConversationScreenCode(preloadChannelsPage)

export const CloudBrowserSettingsPage = lazy(() => import('./pages/admin/CloudBrowserSettingsPage').then((m) => ({ default: m.CloudBrowserSettingsPage })))
export const SuperUsersPage = lazy(() => import('./pages/admin/SuperUsersPage').then((m) => ({ default: m.SuperUsersPage })))
export const SafeguardingPage = lazy(() =>
  import('./pages/admin/SafeguardingPage').then((m) => ({ default: m.SafeguardingPage })))
export const SafeguardingCasePage = lazy(() =>
  import('./pages/admin/SafeguardingCasePage').then((m) => ({ default: m.SafeguardingCasePage })))
export const SupervisedConversationsPage = lazy(() =>
  import('./pages/admin/SupervisedConversationsPage').then((m) => ({ default: m.SupervisedConversationsPage })))
export const SiteAgentEmbedPage = lazy(() =>
  import('./pages/SiteAgentEmbedPage').then((m) => ({ default: m.SiteAgentEmbedPage })))
export const SiteAgentSignInPage = lazy(() =>
  import('./pages/SiteAgentSignInPage').then((m) => ({ default: m.SiteAgentSignInPage })))

export const SmsNumbersPage = lazy(() => import('./pages/admin/SmsNumbersPage').then((m) => ({ default: m.SmsNumbersPage })))
export const SmsNumberPage = lazy(() => import('./pages/admin/SmsNumberPage').then((m) => ({ default: m.SmsNumberPage })))
export const SmsAddNumberPage = lazy(() => import('./pages/admin/SmsAddNumberPage').then((m) => ({ default: m.SmsAddNumberPage })))
export const SmsApplicationPage = lazy(() => import('./pages/admin/SmsApplicationPage').then((m) => ({ default: m.SmsApplicationPage })))
export const SmsTeamNumberPage = lazy(() => import('./pages/admin/SmsTeamNumberPage').then((m) => ({ default: m.SmsTeamNumberPage })))
export const EmailAddressesPage = lazy(() =>
  import('./pages/admin/EmailAddressesPage').then((m) => ({ default: m.EmailAddressesPage })))
export const AddEmailAddressPage = lazy(() =>
  import('./pages/admin/AddEmailAddressPage').then((m) => ({ default: m.AddEmailAddressPage })))
export const EmailAddressAccountPage = lazy(() =>
  import('./pages/settings/AccountPage').then((m) => ({ default: m.EmailAddressAccountPage })))

// Every route component the router mounts behind `React.lazy`, kept beside the
// router rather than in it: the table of routes is what a person reads that
// file for, and a hundred and twenty import lines above it is not part of that
// table. The reason they are lazy — and the one Suspense boundary that renders
// them — stay in `router.tsx`.

export const BrowserWindowPage = lazy(() =>
  import('./pages/BrowserWindowPage').then((m) => ({ default: m.BrowserWindowPage })),
)
export const DocumentWindowPage = lazy(() =>
  import('./pages/DocumentWindowPage').then((m) => ({ default: m.DocumentWindowPage })),
)
export const SearchPage = lazy(() => import('./pages/SearchPage').then((m) => ({ default: m.SearchPage })))
export const SharedBoardPage = lazy(() =>
  import('./pages/project/SharedBoardPage').then((m) => ({ default: m.SharedBoardPage })),
)
export const ProjectDirectoryPage = lazy(() =>
  import('./pages/project/ProjectDirectoryPage').then((m) => ({ default: m.ProjectDirectoryPage })),
)
export const AlertsPage = lazy(() => import('./pages/AlertsPage').then((m) => ({ default: m.AlertsPage })))
export const NewsPage = lazy(() => import('./pages/NewsPage').then((m) => ({ default: m.NewsPage })))
export const AnnouncementsPage = lazy(() => import('./pages/AnnouncementsPage').then(
  (m) => ({ default: m.AnnouncementsPage }),
))
export const NewAgentPage = lazy(() =>
  import('./pages/AgentDetailPage').then((m) => ({ default: m.NewAgentPage })),
)
export const AgentMailboxPage = lazy(() =>
  import('./pages/AgentMailboxPage').then((m) => ({ default: m.AgentMailboxPage })),
)
export const ConnectedMailPage = lazy(() =>
  import('./pages/ConnectedMailPage').then((m) => ({ default: m.ConnectedMailPage })),
)
export const ChannelsInboxTriagePage = lazy(() =>
  import('./pages/ChannelsInboxTriagePage').then((m) => ({ default: m.ChannelsInboxTriagePage })),
)
export const CommsPage = lazy(() =>
  import('./pages/CommsPage').then((m) => ({ default: m.CommsPage })),
)
export const CommsDashboardPage = lazy(() =>
  import('./pages/comms/CommsDashboardPage').then((m) => ({ default: m.CommsDashboardPage })),
)
export const CommsAccountsPage = lazy(() =>

  import('./pages/CommsAccountsPage').then((m) => ({ default: m.CommsAccountsPage })),
)
export const CommsConnectMetaPage = lazy(() =>
  import('./pages/comms/ConnectMetaPage').then((m) => ({ default: m.CommsConnectMetaPage })),
)
export const CommsContactsPage = lazy(() =>
  import('./pages/comms/CommsContactsPage').then((m) => ({ default: m.CommsContactsPage })),
)
export const CommsContactDetailPage = lazy(() =>
  import('./pages/comms/CommsContactDetailPage').then((m) => ({ default: m.CommsContactDetailPage })),
)
export const CommsCustomerDetailPage = lazy(() =>
  import('./pages/comms/CommsCustomerDetailPage').then((m) => ({ default: m.CommsCustomerDetailPage })),
)
export const CommsCrmSettingsPage = lazy(() =>
  import('./pages/comms/CommsCrmSettingsPage').then((m) => ({ default: m.CommsCrmSettingsPage })),
)
export const CommsSavedRepliesPage = lazy(() =>
  import('./pages/comms/CommsSavedRepliesPage').then((m) => ({ default: m.CommsSavedRepliesPage })),
)
export const CommsTrackingSettingsPage = lazy(() =>
  import('./pages/comms/CommsTrackingSettingsPage').then((m) => ({ default: m.CommsTrackingSettingsPage })),
)
export const CommsSalesLifecyclePage = lazy(() =>
  import('./pages/comms/CommsSalesLifecyclePage').then(m => ({ default: m.CommsSalesLifecyclePage })),
)
export const CommsTranslationSettingsPage = lazy(() =>
  import('./pages/comms/CommsTranslationSettingsPage').then((m) => ({ default: m.CommsTranslationSettingsPage })),
)
export const CommsNewsletterPage = lazy(() =>
  import('./pages/comms/CommsNewsletterPage').then((m) => ({ default: m.CommsNewsletterPage })),
)
export const CommsNewsletterCampaignPage = lazy(() =>
  import('./pages/comms/CommsNewsletterCampaignPage').then((m) => ({ default: m.CommsNewsletterCampaignPage })),
)
export const CommsNewsletterContentPage = lazy(() =>
  import('./pages/comms/CommsNewsletterContentPage').then((m) => ({ default: m.CommsNewsletterContentPage })),
)
export const CommsOutreachHomePage = lazy(() =>
  import('./pages/comms/CommsOutreachHomePage').then((m) => ({ default: m.CommsOutreachHomePage })),
)
export const CommsOutboxPage = lazy(() =>
  import('./pages/comms/CommsOutboxPage').then((m) => ({ default: m.CommsOutboxPage })),
)
export const CommsOutreachBatchPage = lazy(() =>
  import('./pages/comms/CommsOutreachBatchPage').then((m) => ({ default: m.CommsOutreachBatchPage })),
)
export const NewsletterUnsubscribePage = lazy(() =>
  import('./pages/NewsletterUnsubscribePage').then((m) => ({ default: m.NewsletterUnsubscribePage })),
)
export const CommsNewsletterFormPage = lazy(() =>
  import('./pages/comms/CommsNewsletterFormPage').then((m) => ({ default: m.CommsNewsletterFormPage })),
)
export const CommsOutreachTemplatePage = lazy(() =>
  import('./pages/comms/CommsOutreachTemplatePage').then((m) => ({ default: m.CommsOutreachTemplatePage })),
)
export const CommsContactFormsPage = lazy(() =>
  import('./pages/comms/CommsContactFormsPage').then((m) => ({ default: m.CommsContactFormsPage })),
)
export const CommsContactFormPage = lazy(() =>
  import('./pages/comms/CommsContactFormsPage').then((m) => ({ default: m.CommsContactFormPage })),
)
export const ContactFormPublicPage = lazy(() =>
  import('./pages/ContactFormPublicPage').then((m) => ({ default: m.ContactFormPublicPage })),
)
export const NewsletterSubscribePage = lazy(() =>
  import('./pages/NewsletterSubscribePage').then((m) => ({ default: m.NewsletterSubscribePage })),
)
export const AgentDetailPage = lazy(() =>
  import('./pages/AgentDetailPage').then((m) => ({ default: m.AgentDetailPage })),
)
export const AgentTodoDetailPage = lazy(() =>
  import('./pages/AgentTodoDetailPage').then((m) => ({ default: m.AgentTodoDetailPage })),
)
export const AgentsPage = lazy(() => import('./pages/AgentsPage').then((m) => ({ default: m.AgentsPage })))
export const SiteAgentsPage = lazy(() =>
  import('./pages/admin/SiteAgentsPage').then((m) => ({ default: m.SiteAgentsPage })))
export const NewSiteAgentPage = lazy(() =>
  import('./pages/admin/SiteAgentsPage').then((m) => ({ default: m.NewSiteAgentPage })))
export const SiteAgentDetailPage = lazy(() =>
  import('./pages/admin/SiteAgentsPage').then((m) => ({ default: m.SiteAgentDetailPage })))
export const AgentStorePage = lazy(() =>
  import('./pages/AgentStorePage').then((m) => ({ default: m.AgentStorePage })),
)
export const AgentListingPage = lazy(() =>
  import('./pages/AgentListingPage').then((m) => ({ default: m.AgentListingPage })),
)
export const AgentPublishPage = lazy(() =>
  import('./pages/AgentPublishPage').then((m) => ({ default: m.AgentPublishPage })),
)
export const AgentTemplatesPage = lazy(() =>
  import('./pages/admin/AgentTemplatesPage').then((m) => ({ default: m.AgentTemplatesPage })),
)
export const AgentTemplatePage = lazy(() =>
  import('./pages/admin/AgentTemplatePage').then((m) => ({ default: m.AgentTemplatePage })),
)
export const AgentTemplateAgentPage = lazy(() =>
  import('./pages/admin/AgentTemplateAgentPage').then((m) => ({ default: m.AgentTemplateAgentPage })),
)
export const AgentStoreReviewPage = lazy(() =>
  import('./pages/admin/AgentStoreReviewPage').then((m) => ({ default: m.AgentStoreReviewPage })),
)
export const AgentStoreSubmissionPage = lazy(() =>
  import('./pages/admin/AgentStoreSubmissionPage').then((m) => ({ default: m.AgentStoreSubmissionPage })),
)
export const ComputersPage = lazy(() =>
  import('./pages/ComputersPage').then((m) => ({ default: m.ComputersPage })),
)
export const YourComputersPage = lazy(() =>
  import('./pages/ComputersPage').then((m) => ({ default: m.YourComputersPage })),
)
export const DevComputerPage = lazy(() =>
  import('./pages/DevComputerPage').then((m) => ({ default: m.DevComputerPage })),
)
export const DevWorkPage = lazy(() =>
  import('./pages/DevWorkPage').then((m) => ({ default: m.DevWorkPage })),
)
export const DevWorkDoorwayPage = lazy(() =>
  import('./pages/DevWorkPage').then((m) => ({ default: m.DevWorkDoorwayPage })),
)
export const DevTicketPage = lazy(() =>
  import('./pages/DevTicketPage').then((m) => ({ default: m.DevTicketPage })),
)
export const DevSessionLogPage = lazy(() =>
  import('./pages/DevSessionLogPage').then((m) => ({ default: m.DevSessionLogPage })),
)
export const DevBuildPage = lazy(() =>
  import('./pages/DevBuildPage').then((m) => ({ default: m.DevBuildPage })),
)
export const DevMachinesPage = lazy(() =>
  import('./pages/DevMachinesPage').then((m) => ({ default: m.DevMachinesPage })),
)
export const DevSessionsPage = lazy(() =>
  import('./pages/DevSessionsPage').then((m) => ({ default: m.DevSessionsPage })),
)
export const DevBuilderellaPage = lazy(() =>
  import('./pages/DevBuilderellaPage').then((m) => ({ default: m.DevBuilderellaPage })),
)
export const DevCiPage = lazy(() =>
  import('./pages/DevCiPage').then((m) => ({ default: m.DevCiPage })),
)
export const DevModelPreferencesPage = lazy(() =>
  import('./pages/DevModelPreferencesPage').then((m) => ({ default: m.DevModelPreferencesPage })),
)
export const DevDeepTestPage = lazy(() =>
  import('./pages/DevDeepTestPage').then((m) => ({ default: m.DevDeepTestPage })),
)
export const DevDeepTestAgreementPage = lazy(() =>
  import('./pages/DevDeepTestPage').then((m) => ({ default: m.DevDeepTestAgreementPage })),
)
export const DevDeepTestExamplePage = lazy(() =>
  import('./pages/DevDeepTestPage').then((m) => ({ default: m.DevDeepTestExamplePage })),
)
export const DevDeepTestExampleFindingPage = lazy(() =>
  import('./pages/DevDeepTestPage').then((m) => ({ default: m.DevDeepTestExampleFindingPage })),
)
export const SecurityProjectPage = lazy(() =>
  import('./pages/SecurityProjectPage').then((m) => ({ default: m.SecurityProjectPage })),
)
export const SecurityProjectFindingPage = lazy(() =>
  import('./pages/SecurityProjectPage').then((m) => ({ default: m.SecurityProjectFindingPage })),
)
export const ProjectArchitectureFindingPage = lazy(() =>
  import('./pages/project/ProjectArchitecture').then((m) => ({ default: m.ProjectArchitectureFindingPage })),
)
export const DevSessionPage = lazy(() =>
  import('./pages/DevSessionPage').then((m) => ({ default: m.DevSessionPage })),
)
export const TablesPage = lazy(() => import('./pages/TablesPage').then((m) => ({ default: m.TablesPage })))
export const TablesDeletedPage = lazy(() =>
  import('./pages/TablesPage').then((m) => ({ default: m.TablesDeletedPage })),
)
export const TablesImportPage = lazy(() =>
  import('./pages/TablesPage').then((m) => ({ default: m.TablesImportPage })),
)
export const TablePage = lazy(() => import('./pages/TablesPage').then((m) => ({ default: m.TablePage })))
export const TableRowPage = lazy(() => import('./pages/TablesPage').then((m) => ({ default: m.TableRowPage })))
export const ExecutorSessionPage = lazy(() =>
  import('./pages/ExecutorSessionPage').then((m) => ({ default: m.ExecutorSessionPage })),
)
export const ExecutorSessionsPage = lazy(() =>
  import('./pages/ExecutorSessionsPage').then((m) => ({ default: m.ExecutorSessionsPage })),
)
export const ComputerDetailPage = lazy(() =>
  import('./pages/ComputerDetailPage').then((m) => ({ default: m.ComputerDetailPage })),
)
export const ChannelConversationComposePage = lazy(() =>
  import('./pages/ChannelConversationComposePage').then((m) => ({
    default: m.ChannelConversationComposePage,
  })),
)
export const ThreadsPage = lazy(() => import('./pages/ThreadsPage').then((m) => ({ default: m.ThreadsPage })))
export const CalendarPage = lazy(() => import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })))
export const CalendarEventPage = lazy(() =>
  import('./pages/CalendarEventPage').then((m) => ({ default: m.CalendarEventPage })),
)
export const CalendarCrewPage = lazy(() =>
  import('./pages/CalendarResourcePage').then((m) => ({ default: m.CalendarCrewPage })),
)
export const CalendarPlacePage = lazy(() =>
  import('./pages/CalendarResourcePage').then((m) => ({ default: m.CalendarPlacePage })),
)
export const CalendarBookablePage = lazy(() =>
  import('./pages/CalendarResourcePage').then((m) => ({ default: m.CalendarBookablePage })),
)
export const UnreadMessagesPage = lazy(() =>
  import('./pages/UnreadMessagesPage').then((m) => ({ default: m.UnreadMessagesPage })),
)
export const FeedbackPage = lazy(() => import('./pages/FeedbackPage').then((m) => ({ default: m.FeedbackPage })))
export const KnowledgeBasePage = lazy(() =>
  import('./pages/KnowledgeBasePage').then((m) => ({ default: m.KnowledgeBasePage })),
)
export const ProjectDashboardPage = lazy(() =>
  import('./pages/project/ProjectDashboardPage').then((m) => ({ default: m.ProjectDashboardPage })),
)
export const AppDetailPage = lazy(() =>
  import('./pages/AppDetailPage').then((m) => ({ default: m.AppDetailPage })),
)
export const AppsPage = lazy(() => import('./pages/AppsPage').then((m) => ({ default: m.AppsPage })))
export const OpsHealthPage = lazy(() =>
  import('./pages/OpsHealthPage').then((m) => ({ default: m.OpsHealthPage })),
)
export const PolicyPage = lazy(() => import('./pages/PolicyPage').then((m) => ({ default: m.PolicyPage })))
export const ProjectsIndexPage = lazy(() =>
  import('./pages/ProjectsIndexPage').then((m) => ({ default: m.ProjectsIndexPage })),
)
export const ProjectView = lazy(() =>
  import('./pages/project/ProjectView').then((m) => ({ default: m.ProjectView })),
)
export const BoardSettingsPage = lazy(() =>
  import('./pages/project/BoardSettingsPage').then((m) => ({ default: m.BoardSettingsPage })),
)
export const ToolsPage = lazy(() => import('./pages/ToolsPage').then((m) => ({ default: m.ToolsPage })))
export const ToolDetailPage = lazy(() =>
  import('./pages/ToolDetailPage').then((m) => ({ default: m.ToolDetailPage })),
)
export const BillingPage = lazy(() =>
  import('./pages/TokenUsagePage').then((m) => ({ default: m.BillingPage })),
)
export const BillingCyclesPage = lazy(() =>
  import('./pages/BillingCyclesPage').then((m) => ({ default: m.BillingCyclesPage })),
)
export const BillingInvoicesPage = lazy(() =>
  import('./pages/BillingInvoicesPage').then((m) => ({ default: m.BillingInvoicesPage })),
)
export const PersonalUsagePage = lazy(() =>
  import('./pages/TokenUsagePage').then((m) => ({ default: m.PersonalUsagePage })),
)
export const TriggerDetailPage = lazy(() =>
  import('./pages/TriggerDetailPage').then((m) => ({ default: m.TriggerDetailPage })),
)
export const WorkflowDesignerPage = lazy(() =>
  import('./pages/WorkflowDesignerPage').then((m) => ({ default: m.WorkflowDesignerPage })),
)
export const TaskSetCreatePage = lazy(() =>
  import('./pages/TaskSetCreatePage').then((m) => ({ default: m.TaskSetCreatePage })),
)
export const TaskSetDetailPage = lazy(() =>
  import('./pages/TaskSetDetailPage').then((m) => ({ default: m.TaskSetDetailPage })),
)

// ── Admin › Organisation and Advanced ───────────────────────────────────────
export const AutomationsPage = lazy(() =>
  import('./pages/admin/AutomationsPage').then((m) => ({ default: m.AutomationsPage })),
)
export const PeoplePage = lazy(() =>
  import('./pages/admin/PeoplePage').then((m) => ({ default: m.PeoplePage })),
)
export const TeamsPage = lazy(() =>
  import('./pages/admin/TeamsPage').then((m) => ({ default: m.TeamsPage })),
)
export const TeamPage = lazy(() =>
  import('./pages/admin/TeamPage').then((m) => ({ default: m.TeamPage })),
)
export const EnterprisePage = lazy(() =>
  import('./pages/admin/EnterprisePage').then((m) => ({ default: m.EnterprisePage })),
)
export const OrganizationPage = lazy(() =>
  import('./pages/admin/OrganizationPage').then((m) => ({ default: m.OrganizationPage })),
)
export const ModelsPage = lazy(() =>
  import('./pages/admin/ModelsPage').then((m) => ({ default: m.ModelsPage })),
)
export const ModelProfilesPage = lazy(() =>
  import('./pages/admin/ModelProfilesPage').then((m) => ({ default: m.ModelProfilesPage })),
)
export const IntegrationPage = lazy(() =>
  import('./pages/admin/integrations/IntegrationPage').then((m) => ({ default: m.IntegrationPage })),
)
export const CompanyConnectionsPage = lazy(() =>
  import('./pages/admin/CompanyConnectionsPage').then((m) => ({ default: m.CompanyConnectionsPage })),
)
export const KeysPage = lazy(() =>
  import('./pages/admin/KeysPage').then((m) => ({ default: m.KeysPage })),
)
export const AdminSecurityPage = lazy(() =>
  import('./pages/settings/SecurityPage').then((m) => ({ default: m.AdminSecurityPage })),
)
export const PersonalSecurityRedirect = lazy(() =>
  import('./pages/settings/SecurityKeysRedirect').then((m) => ({ default: m.PersonalSecurityRedirect })),
)
export const OrganizationPairedAgentDetailPage = lazy(() =>
  import('./pages/settings/PairedAgentDetailPage').then(
    (m) => ({ default: m.OrganizationPairedAgentDetailPage }),
  ),
)
export const AuditEntryPage = lazy(() =>
  import('./pages/admin/AuditEntryPage').then((m) => ({ default: m.AuditEntryPage })),
)
export const OverviewPage = lazy(() =>
  import('./pages/admin/OverviewPage').then((m) => ({ default: m.OverviewPage })),
)
export const PushCredentialsPage = lazy(() =>
  import('./pages/settings/PushCredentialsPage').then((m) => ({ default: m.PushCredentialsPage })),
)
export const SessionDebugPage = lazy(() =>
  import('./pages/admin/SessionDebugPage').then((m) => ({ default: m.SessionDebugPage })),
)
export const TeamArchiveReceiptPage = lazy(() =>
  import('./pages/TeamArchiveReceiptPage').then(m => ({ default: m.TeamArchiveReceiptPage })),
)
export const UsagePage = lazy(() =>
  import('./pages/admin/UsagePage').then((m) => ({ default: m.UsagePage })),
)
export const TelemetryPage = lazy(() =>
  import('./pages/admin/TelemetryPage').then((m) => ({ default: m.TelemetryPage })),
)
export const ModelPricingPage = lazy(() =>
  import('./pages/admin/ModelPricingPage').then((m) => ({ default: m.ModelPricingPage })),
)
export const SuperModelsPage = lazy(() =>
  import('./pages/admin/SuperModelsPage').then((m) => ({ default: m.SuperModelsPage })),
)

// ── Your settings ───────────────────────────────────────────────────────────
export const SettingsProfilePage = lazy(() =>
  import('./pages/settings/SettingsProfilePage').then((m) => ({ default: m.SettingsProfilePage })),
)
export const NotificationsPage = lazy(() =>
  import('./pages/settings/NotificationsPage').then((m) => ({ default: m.NotificationsPage })),
)
export const AppearancePage = lazy(() =>
  import('./pages/settings/AppearancePage').then((m) => ({ default: m.AppearancePage })),
)
export const StatusesPage = lazy(() =>
  import('./pages/settings/StatusesPage').then((m) => ({ default: m.StatusesPage })),
)
export const StatusDetailPage = lazy(() =>
  import('./pages/settings/StatusDetailPage').then((m) => ({ default: m.StatusDetailPage })),
)
export const ConnectionsPage = lazy(() =>
  import('./pages/settings/ConnectionsPage').then((m) => ({ default: m.ConnectionsPage })),
)
export const ConnectAppPage = lazy(() =>
  import('./pages/settings/ConnectAppPage').then((m) => ({ default: m.ConnectAppPage })),
)
export const PersonalAccountPage = lazy(() =>
  import('./pages/settings/AccountPage').then((m) => ({ default: m.PersonalAccountPage })),
)
export const CompanyAccountPage = lazy(() =>
  import('./pages/settings/AccountPage').then((m) => ({ default: m.CompanyAccountPage })),
)
export const SecretsPage = lazy(() =>
  import('./pages/settings/SecretsPage').then((m) => ({ default: m.SecretsPage })),
)
export const SecurityPage = lazy(() =>
  import('./pages/settings/SecurityPage').then((m) => ({ default: m.SecurityPage })),
)
export const PairedAgentDetailPage = lazy(() =>
  import('./pages/settings/PairedAgentDetailPage').then((m) => ({ default: m.PairedAgentDetailPage })),
)

export const GooglePage = lazy(() => import('./pages/settings/GooglePage').then((m) => ({ default: m.GooglePage })))
export const GoogleAccountPage = lazy(() => import('./pages/settings/AccountPage').then((m) => ({ default: m.GoogleAccountPage })))

export const CommsBusinessesPage = lazy(() => import('./pages/comms/CommsBusinessesPage').then((m) => ({ default: m.CommsBusinessesPage })))
export const CommsBusinessDetailPage = lazy(() => import('./pages/comms/CommsBusinessDetailPage').then((m) => ({ default: m.CommsBusinessDetailPage })))
export const CommsCrmFieldsPage = lazy(() => import('./pages/comms/CommsCrmFieldsPage').then((m) => ({ default: m.CommsCrmFieldsPage })))

export const CommsObjectsPage = lazy(() => import('./pages/comms/CommsObjectsPage').then((m) => ({ default: m.CommsObjectsPage })))

export const CommsLocationsPage = lazy(() => import('./pages/comms/CommsLocationsPage').then((m) => ({ default: m.CommsLocationsPage })))

export const CommsRecordDetailPage = lazy(() => import('./pages/comms/CommsRecordDetailPage').then((m) => ({ default: m.CommsRecordDetailPage })))

export const CommsProfileModelPage = lazy(() => import('./pages/comms/CommsProfileModelPage').then((m) => ({ default: m.CommsProfileModelPage })))

export const AgentCommunicationPage = lazy(() =>
  import('./pages/AgentCommunicationPage').then((m) => ({ default: m.AgentCommunicationPage })),
)

export const AgentCommunicationHistoryPage = lazy(() =>
  import('./pages/AgentCommunicationHistoryPage').then((m) => ({ default: m.AgentCommunicationHistoryPage })),
)

export const ToolFeedbackPage = lazy(() => import('./pages/admin/ToolFeedbackPage').then((m) => ({ default: m.ToolFeedbackPage })))
export const PlatformSkillsPage = lazy(() =>
  import('./pages/admin/PlatformSkillsPage').then((m) => ({ default: m.PlatformSkillsPage })),
)

export const CommsActivityPage = lazy(() =>
  import('./pages/comms/CommsActivityPage').then((m) => ({ default: m.CommsActivityPage })),
)

export const CommsTasksPage = lazy(() => import('./pages/comms/CommsTasksPage').then(m => ({ default: m.CommsTasksPage })))
export const CommsTaskDetailPage = lazy(() => import('./pages/comms/CommsTaskDetailPage').then(m => ({ default: m.CommsTaskDetailPage })))

export const FinanceSettingsPage = lazy(() =>
  import('./pages/admin/FinanceSettingsPage').then(m => ({ default: m.FinanceSettingsPage })))
export const StaffPayrollPage = lazy(() => import('./pages/PayrollPage').then(m => ({ default: m.StaffPayrollPage })))
export const PayrollImportPage = lazy(() =>
  import('./pages/finance-payroll/PayrollImportPage').then(m => ({ default: m.PayrollImportPage })))
export const PayrollTimePage = lazy(() => import('./pages/PayrollPage').then(m => ({ default: m.PayrollTimePage })))
export const FinancePage = lazy(() => import('./pages/FinancePage').then(m => ({ default: m.FinancePage })))
