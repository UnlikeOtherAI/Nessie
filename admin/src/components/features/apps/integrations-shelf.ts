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
  slug === 'odoo' || slug === 'google-analytics'
    ? `/admin/apps/${slug}`
    : `/admin/apps/integrations/${slug}`

export type Integration = {
  slug: IntegrationSlug
}

export type IntegrationGroup = {
  id: 'ai' | 'analytics' | 'browsers' | 'business' | 'chat' | 'mail' | 'tickets'
  items: readonly Integration[]
}

export const INTEGRATION_GROUPS: readonly IntegrationGroup[] = [
  {
    id: 'mail',
    items: [
      { slug: 'google-workspace' },
      { slug: 'microsoft-365' },
    ],
  },
  {
    id: 'chat',
    items: [
      { slug: 'slack' },
    ],
  },
  {
    id: 'tickets',
    items: [
      { slug: 'jira' },
      { slug: 'linear' },
      { slug: 'github' },
      { slug: 'trello' },
    ],
  },
  { id: 'business', items: [{ slug: 'odoo' }] },
  { id: 'analytics', items: [{ slug: 'google-analytics' }] },
  {
    id: 'browsers',
    items: [
      { slug: 'cloud-browser' },
    ],
  },
  {
    id: 'ai',
    items: [
      { slug: 'deep-water' },
      { slug: 'local-ai' },
      { slug: 'memory' },
    ],
  },
]
