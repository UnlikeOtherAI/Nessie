import { lazy } from 'react'
import { useTranslation } from 'react-i18next'
import type { NativeAdminPage } from '@nessie/screen-bar'
import { useIsSuperAdmin } from '../../facades/auth/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useAdminNavViewer } from './admin-menu/useAdminNavViewer'
import { adminNavItemTranslationKey, getAdminHomeDoorways, SUPER_USERS_PATH } from './admin-nav-items'
import { AdminContent } from '../../components/features/native-admin/AdminContent'
import type { AdminItem, AdminPublisher } from '../../lib/native-admin-presentation'

const Apps = lazy(() => import('../../components/features/native-admin/Apps'))
const Google = lazy(() => import('../../components/features/native-admin/Google'))
const PhoneNumbers = lazy(() => import('../../components/features/native-admin/PhoneNumbers'))
const PhoneNumber = lazy(() => import('../../components/features/native-admin/PhoneNumber'))
const Integration = lazy(() => import('../../components/features/native-admin/Integration'))
const NewBatch = lazy(() => import('../../components/features/native-admin/NewBatch'))
const Batch = lazy(() => import('../../components/features/native-admin/Batch'))
const Pricing = lazy(() => import('../../components/features/native-admin/Pricing'))
const Usage = lazy(() => import('../../components/features/native-admin/Usage'))
const ToolDetail = lazy(() => import('../../components/features/native-admin/ToolDetail'))
const Tools = lazy(() => import('../../components/features/native-admin/Tools'))
const CloudBrowsers = lazy(() => import('../../components/features/native-admin/CloudBrowsers'))
const PushCredentials = lazy(() => import('../../components/features/native-admin/PushCredentials'))
const Announcements = lazy(() => import('../../components/features/native-admin/Announcements'))
const PlatformSkills = lazy(() => import('../../components/features/native-admin/PlatformSkills'))
const ModelProfiles = lazy(() => import('../../components/features/native-admin/ModelProfiles'))
const SuperModels = lazy(() => import('../../components/features/native-admin/SuperModels'))
const Models = lazy(() => import('../../components/features/native-admin/Models'))
const Account = lazy(() => import('../../components/features/native-admin/Account'))
const NewEmail = lazy(() => import('../../components/features/native-admin/NewEmail'))
const CompanyConnections = lazy(() => import('../../components/features/native-admin/CompanyConnections'))
const EmailAddresses = lazy(() => import('../../components/features/native-admin/EmailAddresses'))
const PhoneApplication = lazy(() => import('../../components/features/native-admin/PhoneApplication'))
const NewPhoneNumber = lazy(() => import('../../components/features/native-admin/NewPhoneNumber'))
const PersonalAccounts = lazy(() => import('../../components/features/native-admin/PersonalAccounts'))
const SessionDebug = lazy(() => import('../../components/features/native-admin/SessionDebug'))
const Team = lazy(() => import('../../components/features/native-admin/Team'))
const Computers = lazy(() => import('../../components/features/native-admin/Computers'))
const Computer = lazy(() => import('../../components/features/native-admin/Computer'))
const Agents = lazy(() => import('../../components/features/native-admin/Agents'))
const AgentPublish = lazy(() => import('../../components/features/native-admin/AgentPublish'))
const AgentMailbox = lazy(() => import('../../components/features/native-admin/AgentMailbox'))
const TodoDetail = lazy(() => import('../../components/features/native-admin/TodoDetail'))
const AgentHistory = lazy(() => import('../../components/features/native-admin/AgentHistory'))
const AgentExchange = lazy(() => import('../../components/features/native-admin/AgentExchange'))
const SiteAgents = lazy(() => import('../../components/features/native-admin/SiteAgents'))
const SiteAgentEditor = lazy(() => import('../../components/features/native-admin/SiteAgentEditor'))
const BillingCycles = lazy(() => import('../../components/features/native-admin/BillingCycles'))
const BillingInvoices = lazy(() => import('../../components/features/native-admin/BillingInvoices'))
const Statuses = lazy(() => import('../../components/features/native-admin/Statuses'))
const StatusDetail = lazy(() => import('../../components/features/native-admin/StatusDetail'))
const Program = lazy(() => import('../../components/features/native-admin/Program'))
const AuditEntry = lazy(() => import('../../components/features/native-admin/AuditEntry'))
const AgentStore = lazy(() => import('../../components/features/native-admin/AgentStore'))
const StoreListing = lazy(() => import('../../components/features/native-admin/StoreListing'))
const StoreSubmission = lazy(() => import('../../components/features/native-admin/StoreSubmission'))
const Templates = lazy(() => import('../../components/features/native-admin/Templates'))
const Template = lazy(() => import('../../components/features/native-admin/Template'))
const TemplateMember = lazy(() => import('../../components/features/native-admin/TemplateMember'))
const StoreReview = lazy(() => import('../../components/features/native-admin/StoreReview'))
const SupervisedConversations = lazy(() => import('../../components/features/native-admin/SupervisedConversations'))
const Teams = lazy(() => import('../../components/features/native-admin/Teams'))
const Enterprise = lazy(() => import('../../components/features/native-admin/Enterprise'))
const ToolFeedback = lazy(() => import('../../components/features/native-admin/ToolFeedback'))
const Notifications = lazy(() => import('../../components/features/native-admin/Notifications'))
const Safeguarding = lazy(() => import('../../components/features/native-admin/Safeguarding'))
const Telemetry = lazy(() => import('../../components/features/native-admin/Telemetry'))
const OpsHealth = lazy(() => import('../../components/features/native-admin/OpsHealth'))
const Overview = lazy(() => import('../../components/features/native-admin/Overview'))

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

function ComputerSessions({ publish }: AdminPublisher) {
  const { t: computers } = useTranslation('executors')
  return <AdminContent publish={publish} title={computers('sessions.title')} sessionView="catalog" items={[]} />
}

function ComputerSession({ publish }: AdminPublisher) {
  const { t: computers } = useTranslation('executors')
  return <AdminContent publish={publish} title={computers('session.title')} sessionView="detail" items={[]} />
}

const pages = {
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
}
const restricted = new Set<NativeAdminPage>([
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
