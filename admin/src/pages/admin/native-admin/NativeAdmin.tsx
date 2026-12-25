import { lazy } from 'react'
import { useTranslation } from 'react-i18next'
import type { NativeAdminPage } from '@nessie/screen-bar'
import { useIsSuperAdmin } from '../../../facades/auth/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAdminNavViewer } from '../../../layouts/admin-shell/admin-menu/useAdminNavViewer'
import { adminNavItemTranslationKey, getAdminHomeDoorways, SUPER_USERS_PATH } from '../../../layouts/admin-shell/admin-nav-items'
import { AdminContent } from './AdminContent'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'

const Apps = lazy(() => import('./Apps'))
const Google = lazy(() => import('./Google'))
const PhoneNumbers = lazy(() => import('./PhoneNumbers'))
const PhoneNumber = lazy(() => import('./PhoneNumber'))
const Integration = lazy(() => import('./Integration'))
const NewBatch = lazy(() => import('./NewBatch'))
const Batch = lazy(() => import('./Batch'))
const Pricing = lazy(() => import('./Pricing'))
const Usage = lazy(() => import('./Usage'))
const ToolDetail = lazy(() => import('./ToolDetail'))
const Tools = lazy(() => import('./Tools'))
const CloudBrowsers = lazy(() => import('./CloudBrowsers'))
const PushCredentials = lazy(() => import('./PushCredentials'))
const Announcements = lazy(() => import('./Announcements'))
const PlatformSkills = lazy(() => import('./PlatformSkills'))
const ModelProfiles = lazy(() => import('./ModelProfiles'))
const SuperModels = lazy(() => import('./SuperModels'))
const Models = lazy(() => import('./Models'))
const Account = lazy(() => import('./Account'))
const NewEmail = lazy(() => import('./NewEmail'))
const CompanyConnections = lazy(() => import('./CompanyConnections'))
const EmailAddresses = lazy(() => import('./EmailAddresses'))
const PhoneApplication = lazy(() => import('./PhoneApplication'))
const NewPhoneNumber = lazy(() => import('./NewPhoneNumber'))
const PersonalAccounts = lazy(() => import('./PersonalAccounts'))
const SessionDebug = lazy(() => import('./SessionDebug'))
const Team = lazy(() => import('./Team'))
const Computers = lazy(() => import('./Computers'))
const Computer = lazy(() => import('./Computer'))
const Profile = lazy(() => import('./Profile'))
const Appearance = lazy(() => import('./Appearance'))
const AccessRules = lazy(() => import('./AccessRules'))
const AppDetail = lazy(() => import('./AppDetail'))
const ConnectApp = lazy(() => import('./ConnectApp'))
const Security = lazy(() => import('./Security'))
const Organisation = lazy(() => import('./Organisation'))
const Billing = lazy(() => import('./Billing'))
const People = lazy(() => import('./People'))
const TriggerDetail = lazy(() => import('./TriggerDetail'))
const Automations = lazy(() => import('./Automations'))
const NewAgent = lazy(() => import('./NewAgent'))
const WorkflowDesigner = lazy(() => import('./WorkflowDesigner'))
const AgentDetail = lazy(() => import('./AgentDetail'))
const Agents = lazy(() => import('./Agents'))
const AgentPublish = lazy(() => import('./AgentPublish'))
const AgentMailbox = lazy(() => import('./AgentMailbox'))
const TodoDetail = lazy(() => import('./TodoDetail'))
const AgentHistory = lazy(() => import('./AgentHistory'))
const AgentExchange = lazy(() => import('./AgentExchange'))
const SiteAgents = lazy(() => import('./SiteAgents'))
const SiteAgentEditor = lazy(() => import('./SiteAgentEditor'))
const BillingCycles = lazy(() => import('./BillingCycles'))
const BillingInvoices = lazy(() => import('./BillingInvoices'))
const Statuses = lazy(() => import('./Statuses'))
const StatusDetail = lazy(() => import('./StatusDetail'))
const Program = lazy(() => import('./Program'))
const AuditEntry = lazy(() => import('./AuditEntry'))
const AgentStore = lazy(() => import('./AgentStore'))
const StoreListing = lazy(() => import('./StoreListing'))
const StoreSubmission = lazy(() => import('./StoreSubmission'))
const Templates = lazy(() => import('./Templates'))
const Template = lazy(() => import('./Template'))
const TemplateMember = lazy(() => import('./TemplateMember'))
const StoreReview = lazy(() => import('./StoreReview'))
const SupervisedConversations = lazy(() => import('./SupervisedConversations'))
const Teams = lazy(() => import('./Teams'))
const Enterprise = lazy(() => import('./Enterprise'))
const ToolFeedback = lazy(() => import('./ToolFeedback'))
const Notifications = lazy(() => import('./Notifications'))
const Safeguarding = lazy(() => import('./Safeguarding'))
const Telemetry = lazy(() => import('./Telemetry'))
const OpsHealth = lazy(() => import('./OpsHealth'))
const Overview = lazy(() => import('./Overview'))

function SuperUsers({ publish }: AdminPublisher) {
  const { t } = useTranslation('shell')
  const viewer = useAdminNavViewer()
  const open = useOpenRoute()
  const links = getAdminHomeDoorways(SUPER_USERS_PATH, viewer)
  const items: AdminItem[] = (links?.destinations ?? []).map(item => ({
    id: item.path, kind: 'row', label: t(adminNavItemTranslationKey(item.path) ?? item.label),
    detail: item.linkDescriptionKey ? t(item.linkDescriptionKey)
      : item.scopeHint ? t(`adminNav.adminNavigation.scopes.${item.scopeHint}`) : undefined,
    run: () => void open(item.path),
  }))
  return <AdminContent title={t('adminNav.adminNavigation.items.superUsers')} items={items} publish={publish} />
}

const ComputerSessions = lazy(() => import('./ComputerSessions'))
const ComputerSession = lazy(() => import('./ComputerSession'))

const pages = {
  agent: AgentDetail,
  workflowDesigner: WorkflowDesigner,
  newWorkflow: WorkflowDesigner,
  newAgent: NewAgent,
  automations: Automations,
  trigger: TriggerDetail,
  people: People,
  billing: Billing,
  organisation: Organisation,
  security: Security,
  app: AppDetail,
  accessRules: AccessRules,
  appearance: Appearance,
  profile: Profile,
  computer: Computer,
  personalComputers: Computers,
  computers: Computers,
  team: Team,
  debug: SessionDebug,
  personalAccounts: PersonalAccounts,
  newPhoneNumber: NewPhoneNumber,
  phoneApplication: PhoneApplication,
  emailAddresses: EmailAddresses,
  connections: CompanyConnections,
  newEmail: NewEmail,
  emailAccount: Account,
  companyAccount: Account,
  googleAccount: Account,
  personalAccount: Account,
  models: Models,
  superModels: SuperModels,
  modelProfiles: ModelProfiles,
  skillPage: PlatformSkills,
  skill: PlatformSkills,
  skills: PlatformSkills,
  announcements: Announcements,
  push: PushCredentials,
  cloudBrowsers: CloudBrowsers,
  tools: Tools,
  toolDetail: ToolDetail,
  usage: Usage,
  pricing: Pricing,
  batch: Batch,
  newBatch: NewBatch,
  integration: Integration,
  teamPhoneNumber: PhoneNumber,
  phoneNumber: PhoneNumber,
  phoneNumbers: PhoneNumbers,
  google: Google,
  supervisedConversations: SupervisedConversations,
  templates: Templates, template: Template, newTemplateMember: TemplateMember, templateMember: TemplateMember,
  safeguarding: Safeguarding, safeguardingCase: Safeguarding,
  computerSessions: ComputerSessions, computerSession: ComputerSession,
  agentPublish: AgentPublish, agentMailbox: AgentMailbox, agentTodo: TodoDetail, agentTodoTemplate: TodoDetail,
  apps: Apps, agents: Agents, agentHistory: AgentHistory, agentExchange: AgentExchange,
  siteAgents: SiteAgents, siteAgent: SiteAgentEditor, newSiteAgent: SiteAgentEditor,
  billingCycles: BillingCycles, billingInvoices: BillingInvoices,
  agentStore: AgentStore, storeListing: StoreListing, storeSubmission: StoreSubmission,
  notifications: Notifications, statuses: Statuses, status: StatusDetail,
  auditEntry: AuditEntry, storeReview: StoreReview, program: Program, personalProgram: Program,
  toolFeedback: ToolFeedback, feedbackReport: ToolFeedback, opsHealth: OpsHealth, telemetry: Telemetry,
  overview: Overview, teams: Teams, enterprise: Enterprise, superUsers: SuperUsers,
  // Your settings: the same controllers, which read which of the two lists they were opened from.
  settingsProfile: Profile, settingsNotifications: Notifications, settingsAppearance: Appearance,
  settingsStatuses: Statuses, settingsStatus: StatusDetail,
  settingsGoogle: Google, settingsGoogleAccount: Account,
  settingsAccounts: PersonalAccounts, settingsAccount: Account,
  settingsComputers: Computers, settingsConnectApp: ConnectApp, settingsSecurity: Security, settingsProgram: Program,
}
const restricted = new Set<NativeAdminPage>([
  'accessRules',
  'debug',
  'superModels',
  'modelProfiles',
  'skillPage',
  'skill',
  'skills',
  'announcements',
  'push',
  'cloudBrowsers',
  'pricing',
  'templates', 'template', 'newTemplateMember', 'templateMember',
  'superUsers', 'storeReview', 'storeSubmission', 'toolFeedback', 'feedbackReport', 'opsHealth', 'telemetry',
])

function Restricted({ page, publish }: { page: NativeAdminPage } & AdminPublisher) {
  const { t: common } = useTranslation('common')
  const { t: shell } = useTranslation('shell')
  const { t: store } = useTranslation('agentStore')
  const { t: feedback } = useTranslation('toolFeedback')
  const { t: operations } = useTranslation('operations')
  const { t: budget } = useTranslation('opsBudget')
  const { t: browser } = useTranslation('browserCloud')
  const { t: settings } = useTranslation('settings')
  const { t: announcements } = useTranslation('announcements')
  const { t: skills } = useTranslation('platformSkills')
  const { t: models } = useTranslation('aiModels')
  if (page === 'accessRules') {
    return <AdminContent title={operations('rootPages.accessRulesTitle')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: common('superAdminAccessRequired') }]} />
  }
  if (page === 'debug') {
    return <AdminContent title={operations('adminPages.sessionDebug')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: common('superAdminAccessRequired') }]} />
  }
  if (page === 'superModels') {
    return <AdminContent title={models('plan.title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: common('superAdminAccessRequired') }]} />
  }
  if (page === 'modelProfiles') {
    return <AdminContent title={models('profiles.title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: models('profiles.refused') }]} />
  }
  if (page === 'skills' || page === 'skill' || page === 'skillPage') {
    return <AdminContent title={skills('title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: skills('deniedTitle'), detail: skills('denied') }]} />
  }
  if (page === 'announcements') {
    return <AdminContent title={announcements('title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: common('superAdminAccessRequired') }]} />
  }
  if (page === 'push') {
    return <AdminContent title={settings('push.title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: common('superAdminAccessRequired') }]} />
  }
  if (page === 'cloudBrowsers') {
    return <AdminContent title={browser('platform.title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: common('superAdminAccessRequired') }]} />
  }
  if (page === 'pricing') {
    return <AdminContent title={budget('pricing.title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: common('superAdminAccessRequired') }]} />
  }
  if (page === 'toolFeedback' || page === 'feedbackReport') {
    return <AdminContent title={feedback('title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: feedback('superusersOnly') }]} />
  }
  if (page === 'opsHealth' || page === 'telemetry') {
    return <AdminContent title={operations(page === 'opsHealth' ? 'health.title' : 'telemetry.title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: common('superAdminAccessRequired') }]} />
  }
  if (page === 'templates' || page === 'template' || page === 'templateMember' || page === 'newTemplateMember') {
    return <AdminContent title={store('templates.title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: store('templates.notSuperUser') }]} />
  }
  if (page === 'storeReview' || page === 'storeSubmission') {
    return <AdminContent title={store('review.title')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: store('review.notReviewer') }]} />
  }
  return <AdminContent title={shell('adminNav.adminNavigation.items.superUsers')} publish={publish}
      items={[{ kind: 'empty', id: 'denied', label: common('superAdminAccessRequired') }]} />
}

export default function NativeAdmin({ page, publish }: { page: NativeAdminPage } & AdminPublisher) {
  const { startupSettled } = useAuthSession()
  const superAdmin = useIsSuperAdmin()
  // The persisted snapshot can still carry a role revoked since the last launch.
  if (startupSettled === false) return null
  if (restricted.has(page) && !superAdmin) return <Restricted page={page} publish={publish} />
  const Page = pages[page]
  return <Page publish={publish} />
}
