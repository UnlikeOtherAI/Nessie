// Every page on nessie.works other than the homepage, in one list.
//
// Rule zero: a capability is not done until a person can reach it. A page that
// exists at a path nothing links to is not a page. So this list — not the
// route table, not the header, not the footer — is the single place a page is
// declared, and all four read from it. Add an entry and the page gets a route,
// a place in the header menu it belongs to, a row in the docs sidebar and a
// footer link, or it does not ship.

import type { ComponentType } from 'react'

import type { Catalogs, CopyGetter, Namespace } from '../i18n/catalog'
import englishPages from '../i18n/english-pages.json'

import { industryPath, industryStructures } from '../industries'
import { industryComponent } from '../industries/UseCasePage'
import { AgentAutomationsPage } from './agent-automations'
import { AgentConversationsPage } from './agent-conversations'
import { AgentsPage } from './agents'
import { AgentsGuidePage } from './agents-guide'
import { ApiPage } from './api'
import { BoardSourcesGuidePage } from './board-sources-guide'
import { BoardsGuidePage } from './boards-guide'
import { BrowsersPage } from './browsers'
import { BrowsersGuidePage } from './browsers-guide'
import { ConnectPage } from './connect'
import { ContactPage } from './contact'
import { CrmPage } from './crm'
import {
  ChannelsGuidePage, ClientsGuidePage, CrmGuidePage, NewslettersGuidePage, OutreachGuidePage,
} from './crm-guides'
import { DashboardsGuidePage } from './dashboards-guide'
import { DevelopmentPage } from './development'
import { DevelopmentGuidePage } from './development-guide'
import { DocsHomePage } from './docs-home'
import { DocumentsPage } from './documents'
import { EmployeesPage } from './employees'
import { EuPage } from './eu'
import { ExecutorsPage } from './executors'
import { ExecutorSetupPage } from './executor-setup'
import { FolderSyncPage } from './folder-sync'
import { InstallationPage } from './installation'
import { LocalAiPage } from './local-ai'
import { LocalModelsGuidePage } from './local-models-guide'
import { McpPage } from './mcp'
import { PrivacyPage } from './privacy'
import { ProjectManagementPage } from './project-management'
import { ProjectsGuidePage } from './projects-guide'
import { SalesPage } from './sales'
import { SalesAgentGuidePage } from './sales-agent-guide'
import { SharedDocumentsPage } from './shared-documents'
import { SiteAgentsPage } from './site-agents'
import { SpreadsheetsPage } from './spreadsheets'
import { TermsPage } from './terms'

/**
 * Which header menu a page hangs under. `none` keeps a page out of the top
 * nav entirely — the legal pages live in the footer, where people look for
 * them, and cluttering the main nav with them helps nobody. `industries`
 * pages are reached from the homepage grid and from each other.
 */
export type PageGroup = 'solutions' | 'industries' | 'resources' | 'why' | 'none'

/**
 * Where a `/docs/` page sits in the documentation: one category per area a
 * person works in, then installing and connecting Nessie
 * (skills/product-docs/SKILL.md). The header's Docs menu, the docs sidebar and
 * the docs home all draw this one tree (`docs-tree.ts`).
 */
export type DocsCategory = 'agents' | 'projects' | 'documents' | 'clients' | 'computers' | 'connect'

/** The categories, in reading order. */
export const DOCS_CATEGORIES: readonly DocsCategory[] = [
  'agents', 'projects', 'documents', 'clients', 'computers', 'connect',
]

/** A page's words about itself, in the reader's language. */
export type PageCopy = {
  /** Rendered as the `<h1>` and the browser tab title. */
  title: string
  /** One sentence under the title, and the `<meta name="description">`. */
  summary: string
  /** Shown in the header menus, the docs sidebar and the footer. */
  navLabel: string
}

export type Page = {
  /**
   * The English URL path, always absolute and without a trailing slash. It
   * names the page in code; each language serves it at its own translated
   * address (`i18n/paths.tsx`).
   */
  path: string
  group: PageGroup
  /** A `/docs/` page's category; every docs page names one. */
  docsCategory?: DocsCategory
  /**
   * The docs page this one sits under, in the same category. One level only:
   * a parent never has a parent of its own.
   */
  docsParent?: string
  /** Catalogs the page reads beyond `common`, loaded before it renders. */
  namespaces: Namespace[]
  copy: (get: CopyGetter) => PageCopy
  /** A legal text: other languages say the English version is the one that applies. */
  legal?: boolean
  /**
   * A wide page owns its whole body, sections and all, including its `<h1>`;
   * the shell gives it the header, the footer and the tab title only.
   */
  wide?: boolean
  Component: ComponentType
}

/** A page whose title, summary and nav label live in `common.pages`. */
const commonCopy = (key: keyof Catalogs['common']['pages']) =>
  (get: CopyGetter): PageCopy => get('common').pages[key]

/**
 * An English-only page's title, summary and nav label. They are bundled, not
 * fetched: the header, the footer and the docs sidebar name these pages in
 * every language.
 */
const englishCopy = (key: keyof typeof englishPages.pages) => (): PageCopy => englishPages.pages[key]

/** The docs sidebar's and the docs search's own words, English like the docs. */
export const docsCopy = englishPages.docs

const noCatalog: CopyGetter = () => {
  throw new Error('An English-only page names itself without reading a catalog')
}

/** The title, summary and nav label of a docs page or article, which read no catalog. */
export const englishPageCopy = (page: Page): PageCopy => page.copy(noCatalog)

export const pages: Page[] = [
  {
    Component: SalesPage,
    copy: englishCopy('sales'),
    group: 'solutions',
    namespaces: ['demos', 'sales', 'scenes'],
    path: '/sales',
  },
  {
    Component: CrmPage,
    copy: englishCopy('crm'),
    group: 'solutions',
    namespaces: ['crm'],
    path: '/crm',
  },
  {
    Component: EmployeesPage,
    copy: englishCopy('employees'),
    group: 'solutions',
    namespaces: ['demos', 'employees'],
    path: '/employees',
  },
  {
    Component: BrowsersPage,
    copy: englishCopy('browsers'),
    group: 'solutions',
    namespaces: ['browsers', 'browsersGuide', 'demos'],
    path: '/browsers',
  },
  {
    Component: AgentsPage,
    copy: englishCopy('agents'),
    group: 'solutions',
    namespaces: ['agents', 'demos'],
    path: '/agents',
  },
  {
    Component: ProjectManagementPage,
    copy: englishCopy('projectManagement'),
    group: 'solutions',
    namespaces: ['projectManagement'],
    path: '/project-management',
  },
  {
    Component: SharedDocumentsPage,
    copy: englishCopy('sharedDocuments'),
    group: 'solutions',
    namespaces: ['sharedDocuments'],
    path: '/shared-documents',
  },
  {
    Component: DevelopmentPage,
    copy: englishCopy('development'),
    group: 'solutions',
    namespaces: ['development'],
    path: '/development',
  },
  {
    Component: LocalAiPage,
    copy: englishCopy('localAi'),
    group: 'solutions',
    namespaces: ['localAi'],
    path: '/local-ai',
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
    copy: englishCopy('docs'),
    group: 'resources',
    namespaces: [],
    path: '/docs',
  },
  {
    Component: AgentsGuidePage,
    copy: englishCopy('agentsGuide'),
    docsCategory: 'agents',
    group: 'resources',
    namespaces: ['agentsGuide'],
    path: '/docs/agents',
  },
  {
    Component: AgentConversationsPage,
    copy: englishCopy('agentConversations'),
    docsCategory: 'agents',
    group: 'resources',
    namespaces: ['agentConversations'],
    path: '/docs/agent-conversations',
  },
  {
    Component: AgentAutomationsPage,
    copy: englishCopy('agentAutomations'),
    docsCategory: 'agents',
    group: 'resources',
    namespaces: ['agentAutomations'],
    path: '/docs/agent-automations',
  },
  {
    Component: ProjectsGuidePage,
    copy: englishCopy('projectsGuide'),
    docsCategory: 'projects',
    group: 'resources',
    namespaces: ['projectsGuide'],
    path: '/docs/projects',
  },
  {
    Component: BoardsGuidePage,
    copy: englishCopy('boardsGuide'),
    docsCategory: 'projects',
    group: 'resources',
    namespaces: ['boardsGuide'],
    path: '/docs/boards',
  },
  {
    Component: BoardSourcesGuidePage,
    copy: englishCopy('boardSourcesGuide'),
    docsCategory: 'projects',
    docsParent: '/docs/boards',
    group: 'resources',
    namespaces: ['boardSourcesGuide'],
    path: '/docs/board-sources',
  },
  {
    Component: DashboardsGuidePage,
    copy: englishCopy('dashboardsGuide'),
    docsCategory: 'projects',
    group: 'resources',
    namespaces: ['dashboardsGuide'],
    path: '/docs/dashboards',
  },
  {
    Component: DocumentsPage,
    copy: englishCopy('documents'),
    docsCategory: 'documents',
    group: 'resources',
    namespaces: ['documents'],
    path: '/docs/documents',
  },
  {
    Component: SpreadsheetsPage,
    copy: englishCopy('spreadsheets'),
    docsCategory: 'documents',
    group: 'resources',
    namespaces: ['spreadsheets'],
    path: '/docs/spreadsheets',
  },
  {
    Component: FolderSyncPage,
    copy: englishCopy('folderSync'),
    docsCategory: 'documents',
    docsParent: '/docs/documents',
    group: 'resources',
    namespaces: ['folderSync'],
    path: '/docs/folder-sync',
  },
  {
    Component: ClientsGuidePage,
    copy: englishCopy('docsClients'),
    docsCategory: 'clients',
    group: 'resources',
    namespaces: ['docsClients'],
    path: '/docs/clients',
  },
  {
    Component: CrmGuidePage,
    copy: englishCopy('docsCrm'),
    docsCategory: 'clients',
    group: 'resources',
    namespaces: ['docsCrm'],
    path: '/docs/crm',
  },
  {
    Component: ChannelsGuidePage,
    copy: englishCopy('docsChannels'),
    docsCategory: 'clients',
    docsParent: '/docs/clients',
    group: 'resources',
    namespaces: ['docsChannels'],
    path: '/docs/customer-channels',
  },
  {
    Component: NewslettersGuidePage,
    copy: englishCopy('docsNewsletters'),
    docsCategory: 'clients',
    group: 'resources',
    namespaces: ['docsNewsletters'],
    path: '/docs/newsletters',
  },
  {
    Component: OutreachGuidePage,
    copy: englishCopy('docsOutreach'),
    docsCategory: 'clients',
    group: 'resources',
    namespaces: ['docsOutreach'],
    path: '/docs/outreach',
  },
  {
    Component: SalesAgentGuidePage,
    copy: englishCopy('salesAgentGuide'),
    docsCategory: 'clients',
    group: 'resources',
    namespaces: ['salesAgentGuide'],
    path: '/docs/sales-agent',
  },
  {
    Component: BrowsersGuidePage,
    copy: englishCopy('browsersGuide'),
    docsCategory: 'agents',
    group: 'resources',
    namespaces: ['browsersGuide'],
    path: '/docs/browsers',
  },
  {
    Component: DevelopmentGuidePage,
    copy: englishCopy('developmentGuide'),
    docsCategory: 'projects',
    group: 'resources',
    namespaces: ['developmentGuide'],
    path: '/docs/development',
  },
  {
    Component: InstallationPage,
    copy: englishCopy('installation'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['installation'],
    path: '/docs/installation',
  },
  {
    Component: ApiPage,
    copy: englishCopy('api'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['api'],
    path: '/docs/api',
  },
  {
    Component: ConnectPage,
    copy: englishCopy('connect'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['connect'],
    path: '/docs/connect',
  },
  {
    Component: McpPage,
    copy: englishCopy('mcp'),
    docsCategory: 'connect',
    group: 'resources',
    namespaces: ['mcp'],
    path: '/docs/mcp',
  },
  {
    Component: ExecutorsPage,
    copy: englishCopy('executors'),
    docsCategory: 'computers',
    group: 'resources',
    namespaces: ['executors'],
    path: '/docs/executors',
  },
  {
    Component: ExecutorSetupPage,
    copy: englishCopy('executorSetup'),
    docsCategory: 'computers',
    docsParent: '/docs/executors',
    group: 'resources',
    namespaces: ['executorSetup'],
    path: '/docs/executor-setup',
  },
  {
    Component: LocalModelsGuidePage,
    copy: englishCopy('localModelsGuide'),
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
    Component: PrivacyPage,
    copy: commonCopy('privacy'),
    group: 'none',
    legal: true,
    namespaces: ['privacy'],
    path: '/privacy',
  },
]

/**
 * The docs and the Solutions articles are written in English only. In every
 * other language they keep that language's header, footer and address, and
 * read their own words from British English (`i18n/english-only.json`).
 */
export const isEnglishOnlyPage = (page: Page): boolean =>
  page.group === 'solutions' || page.path === '/docs' || page.path.startsWith('/docs/')

/** What docs search indexes: every docs page and every Solutions article. */
export type SearchablePage = { kind: 'docs' | 'article'; path: string }
export const searchablePages = (): SearchablePage[] =>
  pages.flatMap((page): SearchablePage[] => page.path.startsWith('/docs/')
    ? [{ kind: 'docs', path: page.path }]
    : page.group === 'solutions' ? [{ kind: 'article', path: page.path }] : [])

export const pagesInGroup = (group: PageGroup): Page[] =>
  pages.filter((page) => page.group === group)

export const legalPages = pages.filter((page) => page.group === 'none')
