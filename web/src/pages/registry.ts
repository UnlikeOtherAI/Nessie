// Every page on nessie.works other than the homepage, in one list.
//
// Rule zero: a capability is not done until a person can reach it. A page that
// exists at a path nothing links to is not a page. So this list — not the
// route table, not the header, not the footer — is the single place a page is
// declared, and all four read from it. Add an entry and the page gets a route,
// a place in the header menu it belongs to, a row in the docs sidebar and a
// footer link, or it does not ship. The guides under `/docs/` are many, so
// they are written out in `docs-pages.ts` and spread into the list here.

import { industryPath, industryStructures } from '../industries'
import { industryComponent } from '../industries/UseCasePage'
import { AgentsPage } from './agents'
import { BrowsersPage } from './browsers'
import { CommunicationPage } from './communication'
import { ContactPage } from './contact'
import { CrmPage } from './crm'
import { TeamFinancePage } from './team-finance'
import { DictationPage } from './dictation'
import { DocsHomePage } from './docs-home'
import { docsGuides } from './docs-pages'
import { DownloadPage } from './download'
import { EmployeesPage } from './employees'
import { EuPage } from './eu'
import { LicencePage } from './licence'
import { LocalAiPage } from './local-ai'
import { MarketingPage } from './marketing'
import { NewBusinessPage } from './new-business'
import { commonCopy, pageMetaCopy, solutionArticle, type Page, type PageGroup } from './page'
import { PrivacyPage } from './privacy'
import { ProjectManagementPage } from './project-management'
import { SalesPage } from './sales'
import { SharedDocumentsPage } from './shared-documents'
import { SiteAgentsPage } from './site-agents'
import { SoftwareFactoryPage } from './software-factory'
import { SupportPage } from './support'
import { TermsPage } from './terms'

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
  ...docsGuides,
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
