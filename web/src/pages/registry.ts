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

import { industryPath, industryStructures } from '../industries'
import { industryComponent } from '../industries/UseCasePage'
import { ApiPage } from './api'
import { BrowsersPage } from './browsers'
import { ConnectPage } from './connect'
import { ContactPage } from './contact'
import { CrmPage } from './crm'
import {
  ChannelsGuidePage, ClientsGuidePage, CrmGuidePage, NewslettersGuidePage, OutreachGuidePage,
} from './crm-guides'
import { EmployeesPage } from './employees'
import { EuPage } from './eu'
import { ExecutorsPage } from './executors'
import { ExecutorSetupPage } from './executor-setup'
import { InstallationPage } from './installation'
import { McpPage } from './mcp'
import { PrivacyPage } from './privacy'
import { SalesPage } from './sales'
import { SiteAgentsPage } from './site-agents'
import { TermsPage } from './terms'

/**
 * Which header menu a page hangs under. `none` keeps a page out of the top
 * nav entirely — the legal pages live in the footer, where people look for
 * them, and cluttering the main nav with them helps nobody. `industries`
 * pages are reached from the homepage grid and from each other.
 */
export type PageGroup = 'solutions' | 'industries' | 'resources' | 'why' | 'none'

/**
 * Where a `/docs/` page sits in the docs sidebar: guides to working in Nessie
 * first, then setting it up and connecting it to other things
 * (skills/product-docs/SKILL.md).
 */
export type DocsSection = 'guides' | 'setup'

/** The sidebar's sections, in reading order. */
export const DOCS_SECTIONS: readonly DocsSection[] = ['guides', 'setup']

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
  /** A `/docs/` page's sidebar section; `setup` when absent. */
  docsSection?: DocsSection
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

export const pages: Page[] = [
  {
    Component: SalesPage,
    copy: commonCopy('sales'),
    group: 'solutions',
    namespaces: ['demos', 'sales', 'scenes'],
    path: '/sales',
  },
  {
    Component: CrmPage,
    copy: commonCopy('crm'),
    group: 'solutions',
    namespaces: ['crm', 'demos'],
    path: '/crm',
  },
  {
    Component: EmployeesPage,
    copy: commonCopy('employees'),
    group: 'solutions',
    namespaces: ['demos', 'employees'],
    path: '/employees',
  },
  {
    Component: BrowsersPage,
    copy: commonCopy('browsers'),
    group: 'solutions',
    namespaces: ['browsers', 'demos'],
    path: '/browsers',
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
    Component: ClientsGuidePage,
    copy: commonCopy('docsClients'),
    docsSection: 'guides',
    group: 'resources',
    namespaces: ['docsClients'],
    path: '/docs/clients',
  },
  {
    Component: CrmGuidePage,
    copy: commonCopy('docsCrm'),
    docsSection: 'guides',
    group: 'resources',
    namespaces: ['docsCrm'],
    path: '/docs/crm',
  },
  {
    Component: ChannelsGuidePage,
    copy: commonCopy('docsChannels'),
    docsSection: 'guides',
    group: 'resources',
    namespaces: ['docsChannels'],
    path: '/docs/customer-channels',
  },
  {
    Component: NewslettersGuidePage,
    copy: commonCopy('docsNewsletters'),
    docsSection: 'guides',
    group: 'resources',
    namespaces: ['docsNewsletters'],
    path: '/docs/newsletters',
  },
  {
    Component: OutreachGuidePage,
    copy: commonCopy('docsOutreach'),
    docsSection: 'guides',
    group: 'resources',
    namespaces: ['docsOutreach'],
    path: '/docs/outreach',
  },
  {
    Component: InstallationPage,
    copy: commonCopy('installation'),
    docsSection: 'setup',
    group: 'resources',
    namespaces: ['installation'],
    path: '/docs/installation',
  },
  {
    Component: ApiPage,
    copy: commonCopy('api'),
    docsSection: 'setup',
    group: 'resources',
    namespaces: ['api'],
    path: '/docs/api',
  },
  {
    Component: ConnectPage,
    copy: commonCopy('connect'),
    docsSection: 'setup',
    group: 'resources',
    namespaces: ['connect'],
    path: '/docs/connect',
  },
  {
    Component: McpPage,
    copy: commonCopy('mcp'),
    docsSection: 'setup',
    group: 'resources',
    namespaces: ['mcp'],
    path: '/docs/mcp',
  },
  {
    Component: ExecutorsPage,
    copy: commonCopy('executors'),
    docsSection: 'setup',
    group: 'resources',
    namespaces: ['executors'],
    path: '/docs/executors',
  },
  {
    Component: ExecutorSetupPage,
    copy: commonCopy('executorSetup'),
    docsSection: 'setup',
    group: 'resources',
    namespaces: ['executorSetup'],
    path: '/docs/executor-setup',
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

export const docsSectionOf = (page: Page): DocsSection => page.docsSection ?? 'setup'

/** The documentation set, in reading order — guides, then setup — and so the docs sidebar. */
export const docsPages = DOCS_SECTIONS.flatMap((section) =>
  pages.filter((page) => page.path.startsWith('/docs/') && docsSectionOf(page) === section))

export const pagesInGroup = (group: PageGroup): Page[] =>
  pages.filter((page) => page.group === group)

export const legalPages = pages.filter((page) => page.group === 'none')
