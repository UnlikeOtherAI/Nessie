/**
 * The Integrations tier of Apps (docs/plans/2026-09-26-admin-ux-overhaul.md
 * §6.3): the services corporate teams actually connect, one card each,
 * grouped by what they are for. Each card opens that service's own page,
 * `/admin/apps/integrations/<slug>`, which knows every way the service can be
 * connected — so a person never meets a community copy of Gmail beside the
 * Google sign-in, and never has to know that a Jira account and a Jira app are
 * one thing.
 *
 * The slugs are a contract with the pages that answer them (the build brief,
 * "Boundaries decided up front"); the icons are `IntegrationsShelf`'s, so this
 * module stays free of React and the icon library and can be asserted as data.
 */

import type { IntegrationSlug } from '@nessie/schemas'

// The slugs are the one list in `@nessie/schemas` the integration pages answer.
// The path is spelled here because a component may not import a page module;
// admin/test/apps-integrations-shelf.test.ts pins it to the pages' own helper.
export const integrationPath = (slug: IntegrationSlug): string =>
  `/admin/apps/integrations/${slug}`

export type Integration = {
  description: string
  name: string
  slug: IntegrationSlug
}

export type IntegrationGroup = {
  id: 'ai' | 'browsers' | 'chat' | 'mail' | 'tickets'
  label: string
  items: readonly Integration[]
}

export const INTEGRATION_GROUPS: readonly IntegrationGroup[] = [
  {
    id: 'mail',
    items: [
      {
        description: 'Gmail, Google Calendar and Meet, for you or for the whole company.',
        name: 'Google Workspace',
        slug: 'google-workspace',
      },
      {
        description: 'Outlook mail and calendar.',
        name: 'Microsoft 365',
        slug: 'microsoft-365',
      },
    ],
    label: 'Mail and calendar',
  },
  {
    id: 'chat',
    items: [
      {
        description: 'Messages and channels from your Slack workspace.',
        name: 'Slack',
        slug: 'slack',
      },
    ],
    label: 'Chat',
  },
  {
    id: 'tickets',
    items: [
      { description: 'Jira issues, on your project boards.', name: 'Jira', slug: 'jira' },
      { description: 'Linear issues, on your project boards.', name: 'Linear', slug: 'linear' },
      { description: 'GitHub issues and pull requests.', name: 'GitHub', slug: 'github' },
      { description: 'Trello cards, on your project boards.', name: 'Trello', slug: 'trello' },
    ],
    label: 'Tickets and code',
  },
  {
    id: 'browsers',
    items: [
      {
        description: 'A browser in the cloud that agents can use for websites.',
        name: 'Cloud browser',
        slug: 'cloud-browser',
      },
    ],
    label: 'Browsers',
  },
  {
    id: 'ai',
    items: [
      {
        description: 'Long research reports, from Nessie’s own research service.',
        name: 'DeepWater research',
        slug: 'deep-water',
      },
      {
        description: 'AI models that run on your own computer and never leave it.',
        name: 'AI on your computer',
        slug: 'local-ai',
      },
    ],
    label: 'AI',
  },
]
