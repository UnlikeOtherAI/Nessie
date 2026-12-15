import { INTEGRATION_SLUGS, type IntegrationSlug } from '@nessie/schemas'

/**
 * The Integrations shelf (plan §6.3): the services corporate teams actually
 * connect, each one page at `/admin/apps/integrations/:slug` that knows every
 * way it can be connected — for you, for a project or channel, for the
 * company — and lists that service's accounts with their status. The Apps
 * catalogue's shelf links here; the slugs are fixed with it.
 *
 * A way that does not exist is said, with the reason, rather than left out: a
 * person who expected to connect Google for a whole project learns why not in
 * the same place they looked.
 */

export type IntegrationWay = {
  /** Where it is done, when it is done on another page. */
  href?: string
  /** Key under settingsConnections.integrations. */
  hrefLabel?: string
  /** Offered here, on this page. */
  here?: boolean
  /** Key under settingsConnections.integrations. */
  sentence: string
}

export type Integration = {
  /** Catalog key for the one-line description. */
  about: string
  /**
   * The description while the operator has not enabled something `about`
   * offers, so the page never promises what the installation cannot do yet.
   */
  aboutUntilEnabled?: { about: string; setting: 'slackPosting' }
  /**
   * The community app of the same service in All apps, said once in words so
   * nobody connects both — never offered beside the sign-in.
   */
  communityNote: string | null
  name: string
  purpose: 'AI' | 'Browsers' | 'Chat' | 'Mail and calendar' | 'Research' | 'Tickets and code'
  slug: IntegrationSlug
  ways: { company: IntegrationWay; project: IntegrationWay; you: IntegrationWay }
}

const NOT_FOR_A_PROJECT = (sentence: string): IntegrationWay => ({ sentence })

const ticketsTool = (slug: 'jira' | 'linear' | 'github' | 'trello', name: string): Integration => ({
  about: 'services.tickets.about',
  communityNote: 'services.tickets.community',
  name,
  purpose: 'Tickets and code',
  slug,
  ways: {
    company: { sentence: 'services.tickets.company' },
    project: {
      href: '/projects',
      hrefLabel: 'openProject',
      sentence: 'services.tickets.project',
    },
    you: { here: true, sentence: 'services.tickets.you' },
  },
})

type DedicatedIntegrationSlug = Exclude<IntegrationSlug, 'odoo' | 'google-analytics'>

export const INTEGRATIONS: Record<DedicatedIntegrationSlug, Integration> = {
  'cloud-browser': {
    about: 'services.cloud-browser.about',
    communityNote: null,
    name: 'Cloud browser',
    purpose: 'Browsers',
    slug: 'cloud-browser',
    ways: {
      company: {
        href: '/admin/connections',
        hrefLabel: 'openCompanyConnections',
        sentence: 'services.cloud-browser.company',
      },
      project: NOT_FOR_A_PROJECT('services.cloud-browser.project'),
      you: { here: true, sentence: 'services.cloud-browser.you' },
    },
  },
  'deep-water': {
    about: 'services.deep-water.about',
    communityNote: null,
    name: 'DeepWater research',
    purpose: 'Research',
    slug: 'deep-water',
    ways: {
      company: { here: true, sentence: 'services.deep-water.company' },
      project: NOT_FOR_A_PROJECT('services.deep-water.project'),
      you: { sentence: 'services.deep-water.you' },
    },
  },
  github: ticketsTool('github', 'GitHub'),
  'google-workspace': {
    about: 'services.google-workspace.about',
    communityNote: 'services.google-workspace.community',
    name: 'Google Workspace',
    purpose: 'Mail and calendar',
    slug: 'google-workspace',
    ways: {
      company: {
        href: '/admin/connections',
        hrefLabel: 'openCompanyConnections',
        sentence: 'services.google-workspace.company',
      },
      project: NOT_FOR_A_PROJECT('services.google-workspace.project'),
      you: { here: true, sentence: 'services.google-workspace.you' },
    },
  },
  jira: ticketsTool('jira', 'Jira'),
  linear: ticketsTool('linear', 'Linear'),
  'local-ai': {
    about: 'services.local-ai.about',
    communityNote: null,
    name: 'Local AI',
    purpose: 'AI',
    slug: 'local-ai',
    ways: {
      company: {
        href: '/admin/models',
        hrefLabel: 'openAiModels',
        sentence: 'services.local-ai.company',
      },
      project: NOT_FOR_A_PROJECT('services.local-ai.project'),
      you: { here: true, sentence: 'services.local-ai.you' },
    },
  },
  memory: {
    about: 'services.memory.about',
    communityNote: null,
    name: 'Memory',
    purpose: 'AI',
    slug: 'memory',
    ways: {
      company: { here: true, sentence: 'services.memory.company' },
      project: NOT_FOR_A_PROJECT('services.memory.project'),
      you: { href: '/admin/agents', hrefLabel: 'openAgents', sentence: 'services.memory.you' },
    },
  },
  'microsoft-365': {
    about: 'services.microsoft-365.about',
    communityNote: 'services.microsoft-365.community',
    name: 'Microsoft 365',
    purpose: 'Mail and calendar',
    slug: 'microsoft-365',
    ways: {
      company: {
        href: '/admin/connections',
        hrefLabel: 'openCompanyConnections',
        sentence: 'services.microsoft-365.company',
      },
      project: NOT_FOR_A_PROJECT('services.microsoft-365.project'),
      you: { here: true, sentence: 'services.microsoft-365.you' },
    },
  },
  slack: {
    about: 'services.slack.about',
    aboutUntilEnabled: { about: 'services.slack.aboutPostingOff', setting: 'slackPosting' },
    communityNote: 'services.slack.community',
    name: 'Slack',
    purpose: 'Chat',
    slug: 'slack',
    ways: {
      company: { sentence: 'services.slack.company' },
      project: NOT_FOR_A_PROJECT('services.slack.project'),
      you: { here: true, sentence: 'services.slack.you' },
    },
  },
  trello: ticketsTool('trello', 'Trello'),
}

export const integrationFor = (slug: string | undefined): Integration | null =>
  slug && slug !== 'odoo' && slug !== 'google-analytics' && (INTEGRATION_SLUGS as readonly string[]).includes(slug)
    ? INTEGRATIONS[slug as DedicatedIntegrationSlug]
    : null

export { integrationPath } from '../../../components/features/apps/integrations-shelf'
