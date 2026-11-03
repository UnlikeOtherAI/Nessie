// Every page on nessie.works other than the homepage, in one list.
//
// Rule zero: a capability is not done until a person can reach it. A page that
// exists at a path nothing links to is not a page. So this list — not the
// route table, not the header, not the footer — is the single place a page is
// declared, and all four read from it. Add an entry and the page gets a route,
// a place in the header menu it belongs to, a row in the docs sidebar and a
// footer link, or it does not ship.

import type { ComponentType } from 'react'

import { industries, industryPath } from '../industries'
import { industryComponent } from '../industries/UseCasePage'
import { ApiPage } from './api'
import { BrowsersPage } from './browsers'
import { ConnectPage } from './connect'
import { ContactPage } from './contact'
import { CrmPage } from './crm'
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

export type Page = {
  /** Rendered as the `<h1>` and the browser tab title. */
  title: string
  /** URL path, always absolute and without a trailing slash. */
  path: string
  /** One sentence under the title, and the `<meta name="description">`. */
  summary: string
  group: PageGroup
  /** Shown in the docs sidebar and the footer; defaults to `title`. */
  navLabel?: string
  /**
   * A wide page owns its whole body, sections and all, including its `<h1>`;
   * the shell gives it the header, the footer and the tab title only.
   */
  wide?: boolean
  Component: ComponentType
}

export const pages: Page[] = [
  {
    Component: SalesPage,
    group: 'solutions',
    navLabel: 'Sales department',
    path: '/sales',
    summary: 'Agents do the lead lists, the first contact and every follow-up. Your salespeople talk to the warm ones.',
    title: 'Your sales department, with agents doing the legwork',
  },
  {
    Component: CrmPage,
    group: 'solutions',
    navLabel: 'CRM and customer channels',
    path: '/crm',
    summary: 'One CRM for people and agents, with phone numbers, WhatsApp, text, shared mailboxes, newsletters and social media.',
    title: 'CRM, phone numbers and every customer channel',
  },
  {
    Component: EmployeesPage,
    group: 'solutions',
    navLabel: 'Digital employees',
    path: '/employees',
    summary: 'One snippet puts a Nessie agent inside the web application or admin panel your team already uses.',
    title: 'Digital employees, inside your own software',
  },
  {
    Component: BrowsersPage,
    group: 'solutions',
    navLabel: 'Agents with browsers',
    path: '/browsers',
    summary: 'Sign an account in once, and agents work in any website your business uses, connector or not.',
    title: 'Agents that use a browser like anyone else',
  },
  ...industries.map((industry): Page => ({
    Component: industryComponent(industry),
    group: 'industries',
    navLabel: industry.label,
    path: industryPath(industry),
    summary: industry.summary,
    title: industry.title,
    wide: true,
  })),
  {
    Component: SiteAgentsPage,
    group: 'why',
    navLabel: 'Site agent setup',
    path: '/site-agents',
    summary: 'How a digital employee is installed: the origin, the script, what it may do and who pays for its AI usage.',
    title: 'Site Agent Toolbox',
  },
  {
    Component: InstallationPage,
    group: 'resources',
    navLabel: 'Installation',
    path: '/docs/installation',
    summary: 'Run Nessie on infrastructure you choose, from a single machine to a managed cloud.',
    title: 'Installing Nessie',
  },
  {
    Component: ApiPage,
    group: 'resources',
    navLabel: 'API',
    path: '/docs/api',
    summary: 'The HTTP API behind every Nessie client, and how to authenticate against it.',
    title: 'API',
  },
  {
    Component: ConnectPage,
    group: 'resources',
    navLabel: 'Connect ChatGPT and Claude',
    path: '/docs/connect',
    summary: 'Add Nessie to ChatGPT, Claude, Claude Code or any MCP client, and choose what it may do as you.',
    title: 'Connect ChatGPT, Claude and other AI apps',
  },
  {
    Component: McpPage,
    group: 'resources',
    navLabel: 'MCP',
    path: '/docs/mcp',
    summary: 'Connect Nessie to MCP servers, and pair an outside agent so it can work in Nessie as you.',
    title: 'MCP and connected tools',
  },
  {
    Component: ExecutorsPage,
    group: 'resources',
    navLabel: 'Remote executors',
    path: '/docs/executors',
    summary: 'Give an agent a real computer to work on — on Linux, macOS or Windows.',
    title: 'Remote executors',
  },
  {
    Component: ExecutorSetupPage,
    group: 'resources',
    navLabel: 'Install an executor',
    path: '/docs/executor-setup',
    summary: 'Install, pair and manage a computer that works with Nessie agents.',
    title: 'Set up a remote executor',
  },
  {
    Component: EuPage,
    group: 'why',
    navLabel: 'EU made and data residency',
    path: '/eu',
    summary: 'Where Nessie is built, where your data lives, and what you control when you host it yourself.',
    title: 'EU made, and where your data lives',
  },
  {
    Component: ContactPage,
    group: 'none',
    navLabel: 'Contact',
    path: '/contact',
    summary: 'Ask us anything about Nessie, from a first look to running it for your whole company.',
    title: 'Contact us',
  },
  {
    Component: TermsPage,
    group: 'none',
    navLabel: 'Terms',
    path: '/terms',
    summary: 'The terms you agree to when you use Nessie Cloud.',
    title: 'Terms and conditions',
  },
  {
    Component: PrivacyPage,
    group: 'none',
    navLabel: 'Privacy',
    path: '/privacy',
    summary: 'What personal data Nessie processes, why, and what you can ask us to do with it.',
    title: 'Privacy policy',
  },
]

/** The documentation set, in reading order — also the docs sidebar. */
export const docsPages = pages.filter((page) => page.path.startsWith('/docs/'))

export const pagesInGroup = (group: PageGroup): Page[] =>
  pages.filter((page) => page.group === group)

export const legalPages = pages.filter((page) => page.group === 'none')
