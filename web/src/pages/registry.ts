// Every page on nessie.works other than the homepage, in one list.
//
// Rule zero: a capability is not done until a person can reach it. A page that
// exists at a path nothing links to is not a page. So this list — not the
// route table, not the header, not the footer — is the single place a page is
// declared, and all four read from it. Add an entry and the page gets a route,
// a place in the header menu it belongs to, a row in the docs sidebar and a
// footer link, or it does not ship.

import { industryPath, industryStructures } from '../industries'
import { industryComponent } from '../industries/UseCasePage'
import { AgentAutomationsPage } from './agent-automations'
import { AgentConversationsPage } from './agent-conversations'
import { AgentsPage } from './agents'
import { AgentsGuidePage } from './agents-guide'
import { ApiPage } from './api'
import { BillingGuidePage } from './billing-guide'
import { BoardSourcesGuidePage } from './board-sources-guide'
import { BoardsGuidePage } from './boards-guide'
import { BrowsersPage } from './browsers'
import { BrowsersGuidePage } from './browsers-guide'
import { CommunicationPage } from './communication'
import { ConnectPage } from './connect'
import { ContactPage } from './contact'
import { CrmPage } from './crm'
import { CtoEngineeringGuidePage } from './cto-engineering-guide'
import { TeamFinancePage } from './team-finance'
import {
  ChannelsGuidePage, ClientsGuidePage, CrmGuidePage, NewslettersGuidePage, OutreachGuidePage,
} from './crm-guides'
import { DashboardsGuidePage } from './dashboards-guide'
import { DevelopmentGuidePage } from './development-guide'
import { DevGuidePage } from './dev-guide'
import { DictationPage } from './dictation'
import { DocsHomePage } from './docs-home'
import { DocumentsPage } from './documents'
import { DownloadPage } from './download'
import { EmployeesPage } from './employees'
import { EuPage } from './eu'
import { ExecutorsPage } from './executors'
import { ExecutorSetupPage } from './executor-setup'
import { FolderSyncPage } from './folder-sync'
import { InboxGuidePage } from './inbox-guide'
import { InstallationPage } from './installation'
import { LicencePage } from './licence'
import { LocalAiPage } from './local-ai'
import { LocalModelsGuidePage } from './local-models-guide'
import { MarketingPage } from './marketing'
import { McpPage } from './mcp'
import { Microsoft365GuidePage } from './microsoft-365-guide'
import { NewBusinessPage } from './new-business'
import { PeopleGuidePage } from './people-guide'
import { commonCopy, pageMetaCopy, solutionArticle, type Page, type PageGroup } from './page'
import { PrivacyPage } from './privacy'
import { ProjectManagementPage } from './project-management'
import { ProjectsGuidePage } from './projects-guide'
import { SalesPage } from './sales'
import { SalesAgentGuidePage } from './sales-agent-guide'
import { SharedDocumentsPage } from './shared-documents'
import { SiteAgentsPage } from './site-agents'
import { SoftwareFactoryPage } from './software-factory'
import { SoftwareFactoryGuidePage } from './software-factory-guide'
import { SpreadsheetsPage } from './spreadsheets'
import { SupportPage } from './support'
import { TablesGuidePage } from './tables-guide'
import { TermsPage } from './terms'
import { UsingNessiePage } from './using-nessie'
import { YourSettingsPage } from './your-settings'

export const pages: Page[] = [
  {
    // The result, for someone deciding whether to talk to us; `/sales` below
    // is how a team runs the same work itself.
    Component: NewBusinessPage,
    copy: pageMetaCopy('newBusiness'),
    group: 'solutions',
    namespaces: ['newBusiness'],
    path: '/new-business',
    wide: true,
  },
  {
    Component: SalesPage,
    copy: pageMetaCopy('sales'),
    group: 'solutions',
    namespaces: ['demos', 'sales', 'scenes'],
    path: '/sales',
  },
  solutionArticle('/crm', 'crm', CrmPage),
  solutionArticle('/team-finance', 'teamFinance', TeamFinancePage),
  {
    // The marketing area's page: agents with browsers in the team's social
    // accounts, and what Clients sends. `/browsers` has the mechanics.
    Component: MarketingPage,
    copy: pageMetaCopy('marketing'),
    group: 'solutions',
    namespaces: ['demos', 'docsNewsletters', 'docsOutreach', 'marketing'],
    path: '/marketing',
  },
  {
    // The communication area's page: the team chat itself.
    Component: CommunicationPage,
    copy: pageMetaCopy('communication'),
    group: 'solutions',
    namespaces: ['communication', 'demos'],
    path: '/communication',
  },
  {
    // The support area's page: the Clients inbox and answers from documents.
    Component: SupportPage,
    copy: pageMetaCopy('support'),
    group: 'solutions',
    namespaces: ['crm', 'docsChannels', 'support'],
    path: '/support',
  },
  {
    Component: EmployeesPage,
    copy: pageMetaCopy('employees'),
    group: 'solutions',
    namespaces: ['demos', 'employees'],
    path: '/employees',
  },
  {
    Component: BrowsersPage,
    copy: pageMetaCopy('browsers'),
    group: 'solutions',
    namespaces: ['browsers', 'browsersGuide', 'demos'],
    path: '/browsers',
  },
  {
    Component: AgentsPage,
    copy: pageMetaCopy('agents'),
    group: 'solutions',
    namespaces: ['agents', 'demos'],
    path: '/agents',
  },
  solutionArticle('/project-management', 'projectManagement', ProjectManagementPage),
  solutionArticle('/shared-documents', 'sharedDocuments', SharedDocumentsPage),
  // The development area's page.
  solutionArticle('/software-factory', 'softwareFactory', SoftwareFactoryPage),
  solutionArticle('/local-ai', 'localAi', LocalAiPage),
  {
    Component: DictationPage,
    copy: pageMetaCopy('dictation'),
    group: 'solutions',
    namespaces: ['localModelsGuide'],
    path: '/dictation',
  },
  ...industryStructures.map((industry): Page => ({
    Component: industryComponent(industry),
    copy: (get) => {
      const { label, summary, title } = get('industryIndex').items[industry.key]
      return { navLabel: label, summary, title }
    },
    group: 'industries',
    namespaces: ['demos', 'industries', 'industryIndex'],
    path: industryPath(industry),
    wide: true,
  })),
  {
    Component: SiteAgentsPage,
    copy: commonCopy('siteAgents'),
    group: 'why',
    namespaces: ['siteAgents'],
    path: '/site-agents',
  },
  {
    // Where the documentation starts; docs.nessie.works redirects here.
    Component: DocsHomePage,
    copy: pageMetaCopy('docs'),
    group: 'resources',
    namespaces: [],
    path: '/docs',
  },
  {
    Component: AgentsGuidePage,
    copy: pageMetaCopy('agentsGuide'),
    docsCategory: 'agents',
    group: 'resources',
    namespaces: ['agentsGuide'],
    path: '/docs/agents',
  },
  {
    Component: AgentConversationsPage,
    copy: pageMetaCopy('agentConversations'),
    docsCategory: 'agents',
    group: 'resources',
    namespaces: ['agentConversations'],
    path: '/docs/agent-conversations',
  },
  {
    Component: AgentAutomationsPage,
    copy: pageMetaCopy('agentAutomations'),
    docsCategory: 'agents',
    group: 'resources',
    namespaces: ['agentAutomations', 'docsClients'],
    path: '/docs/agent-automations',
  },
  {
    Component: ProjectsGuidePage,
    copy: pageMetaCopy('projectsGuide'),
    docsCategory: 'projects',
    group: 'resources',
    namespaces: ['projectsGuide'],
    path: '/docs/projects',
  },
  {
    Component: BoardsGuidePage,
    copy: pageMetaCopy('boardsGuide'),
    docsCategory: 'projects',
    group: 'resources',
    namespaces: ['boardsGuide'],
    path: '/docs/boards',
  },
  {
    Component: BoardSourcesGuidePage,
    copy: pageMetaCopy('boardSourcesGuide'),
    docsCategory: 'projects',
    docsParent: '/docs/boards',
    group: 'resources',
    namespaces: ['boardSourcesGuide'],
    path: '/docs/board-sources',
  },
  {
    Component: DashboardsGuidePage,
    copy: pageMetaCopy('dashboardsGuide'),
    docsCategory: 'projects',
    group: 'resources',
    namespaces: ['dashboardsGuide'],
    path: '/docs/dashboards',
  },
  {
    Component: DocumentsPage,
    copy: pageMetaCopy('documents'),
    docsCategory: 'documents',
    group: 'resources',
    namespaces: ['documents'],
    path: '/docs/documents',
  },
  {
    Component: SpreadsheetsPage,
    copy: pageMetaCopy('spreadsheets'),
    docsCategory: 'documents',
    group: 'resources',
    namespaces: ['spreadsheets'],
    path: '/docs/spreadsheets',
  },
  {
    Component: TablesGuidePage,
    copy: pageMetaCopy('tablesGuide'),
    docsCategory: 'documents',
    group: 'resources',
    namespaces: ['tablesGuide'],
    path: '/docs/tables',
  },
  {
    Component: FolderSyncPage,
    copy: pageMetaCopy('folderSync'),
    docsCategory: 'documents',
    docsParent: '/docs/documents',
    group: 'resources',
    namespaces: ['folderSync'],
    path: '/docs/folder-sync',
  },
  {
    Component: ClientsGuidePage,
    copy: pageMetaCopy('docsClients'),
    docsCategory: 'clients',
    group: 'resources',
    namespaces: ['docsClients'],
    path: '/docs/clients',
  },
  {
    Component: CrmGuidePage,
    copy: pageMetaCopy('docsCrm'),
    docsCategory: 'clients',
    group: 'resources',
    namespaces: ['docsCrm'],
    path: '/docs/crm',
  },
  {
    Component: ChannelsGuidePage,
    copy: pageMetaCopy('docsChannels'),
    docsCategory: 'clients',
    docsParent: '/docs/clients',
    group: 'resources',
    namespaces: ['docsChannels'],
    path: '/docs/customer-channels',
  },
  {
    Component: NewslettersGuidePage,
    copy: pageMetaCopy('docsNewsletters'),
    docsCategory: 'clients',
    group: 'resources',
    namespaces: ['docsNewsletters'],
    path: '/docs/newsletters',
  },
  {
    Component: OutreachGuidePage,
    copy: pageMetaCopy('docsOutreach'),
    docsCategory: 'clients',
    group: 'resources',
    namespaces: ['docsOutreach'],
    path: '/docs/outreach',
  },
  {
    Component: SalesAgentGuidePage,
    copy: pageMetaCopy('salesAgentGuide'),
    docsCategory: 'clients',
    group: 'resources',
    namespaces: ['salesAgentGuide'],
    path: '/docs/sales-agent',
  },
  {
    Component: BrowsersGuidePage,
    copy: pageMetaCopy('browsersGuide'),
    docsCategory: 'agents',
    group: 'resources',
    namespaces: ['browsersGuide'],
    path: '/docs/browsers',
  },
  {
    Component: SoftwareFactoryGuidePage,
    copy: pageMetaCopy('softwareFactoryGuide'),
    docsCategory: 'projects',
    group: 'resources',
    namespaces: ['softwareFactoryGuide'],
    path: '/docs/software-factory',
  },
  {
    Component: DevelopmentGuidePage,
    copy: pageMetaCopy('developmentGuide'),
    docsCategory: 'projects',
    group: 'resources',
    namespaces: ['developmentGuide'],
    path: '/docs/development',
  },
  {
    Component: DevGuidePage,
    copy: pageMetaCopy('devGuide'),
    docsCategory: 'projects',
    docsParent: '/docs/development',
    group: 'resources',
    namespaces: ['devGuide'],
    path: '/docs/dev',
  },
  {
    Component: CtoEngineeringGuidePage,
    copy: pageMetaCopy('ctoEngineeringGuide'),
    docsCategory: 'projects',
    docsParent: '/docs/development',
    group: 'resources',
    namespaces: ['ctoEngineeringGuide'],
    path: '/docs/cto-engineering',
  },
  {
    Component: InstallationPage,
    copy: pageMetaCopy('installation'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['installation'],
    path: '/docs/installation',
  },
  {
    Component: UsingNessiePage,
    copy: pageMetaCopy('usingNessie'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['usingNessie'],
    path: '/docs/using-nessie',
  },
  {
    Component: InboxGuidePage,
    copy: pageMetaCopy('inboxGuide'),
    docsCategory: 'connect',
    docsParent: '/docs/using-nessie',
    group: 'resources',
    namespaces: ['inboxGuide'],
    path: '/docs/inbox',
  },
  {
    Component: PeopleGuidePage,
    copy: pageMetaCopy('peopleGuide'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['peopleGuide'],
    path: '/docs/people',
  },
  {
    Component: YourSettingsPage,
    copy: pageMetaCopy('yourSettings'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['yourSettings'],
    path: '/docs/your-settings',
  },
  {
    Component: BillingGuidePage,
    copy: pageMetaCopy('billingGuide'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['billingGuide'],
    path: '/docs/billing',
  },
  {
    Component: ApiPage,
    copy: pageMetaCopy('api'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['api'],
    path: '/docs/api',
  },
  {
    Component: ConnectPage,
    copy: pageMetaCopy('connect'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['connect'],
    path: '/docs/connect',
  },
  {
    Component: McpPage,
    copy: pageMetaCopy('mcp'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['mcp'],
    path: '/docs/mcp',
  },
  {
    Component: Microsoft365GuidePage,
    copy: pageMetaCopy('microsoft365Guide'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['microsoft365Guide'],
    path: '/docs/microsoft-365',
  },
  {
    Component: ExecutorsPage,
    copy: pageMetaCopy('executors'),
    docsCategory: 'computers',
    group: 'resources',
    namespaces: ['executors'],
    path: '/docs/executors',
  },
  {
    Component: ExecutorSetupPage,
    copy: pageMetaCopy('executorSetup'),
    docsCategory: 'computers',
    docsParent: '/docs/executors',
    group: 'resources',
    namespaces: ['executorSetup'],
    path: '/docs/executor-setup',
  },
  {
    Component: LocalModelsGuidePage,
    copy: pageMetaCopy('localModelsGuide'),
    docsCategory: 'computers',
    docsParent: '/docs/executors',
    group: 'resources',
    namespaces: ['localModelsGuide'],
    path: '/docs/local-models',
  },
  {
    Component: EuPage,
    copy: commonCopy('eu'),
    group: 'why',
    namespaces: ['eu'],
    path: '/eu',
  },
  {
    // The apps a person installs. Out of the menus: the header links it by
    // name and the footer lists it under Product (`home/content.ts`).
    Component: DownloadPage,
    copy: pageMetaCopy('download'),
    group: 'none',
    namespaces: ['download'],
    path: '/download',
    wide: true,
  },
  {
    Component: ContactPage,
    copy: commonCopy('contact'),
    group: 'none',
    namespaces: ['contact'],
    path: '/contact',
  },
  {
    Component: TermsPage,
    copy: commonCopy('terms'),
    group: 'none',
    legal: true,
    namespaces: ['terms'],
    path: '/terms',
  },
  {
    Component: LicencePage,
    copy: (get) => ({
      navLabel: get('common').footer.licence,
      title: 'Nessie Source License',
      summary: get('common').hosting.free,
    }),
    group: 'none',
    legal: true,
    namespaces: [],
    path: '/licence',
  },
  {
    Component: PrivacyPage,
    copy: commonCopy('privacy'),
    group: 'none',
    legal: true,
    namespaces: ['privacy'],
    path: '/privacy',
  },
]

export const pagesInGroup = (group: PageGroup): Page[] =>
  pages.filter((page) => page.group === group)

export const legalPages = pages.filter((page) => page.group === 'none')
