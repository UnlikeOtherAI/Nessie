import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { INTEGRATION_SLUGS } from '@nessie/schemas'

import { INTEGRATION_GROUPS, integrationPath } from '../src/components/features/apps/integrations-shelf.js'
import { integrationPath as integrationPagePath } from '../src/components/features/apps/integrations.js'

type AppsCatalog = {
  integrations?: {
    groups?: Record<string, string>
    items?: Record<string, { description?: string; name?: string }>
  }
}

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('the Integrations shelf links each service once and keeps the agreed grouping', () => {
  const shelved = INTEGRATION_GROUPS.flatMap((group) => group.items.map((item) => item.slug))
  assert.deepEqual([...shelved].sort(), [...INTEGRATION_SLUGS].sort(), 'every service has one card')
  assert.deepEqual(INTEGRATION_GROUPS.map((group) => group.id), [
    'mail', 'chat', 'tickets', 'business', 'analytics', 'browsers', 'ai',
  ])
  assert.deepEqual(INTEGRATION_GROUPS.map((group) => group.items.map((item) => item.slug)), [
    ['google-workspace', 'microsoft-365'],
    ['slack'],
    ['jira', 'linear', 'github', 'trello'],
    ['odoo'],
    ['google-analytics'],
    ['cloud-browser'],
    ['deep-water', 'local-ai', 'memory'],
  ])
  assert.equal(integrationPath('odoo'), '/admin/apps/odoo')
  assert.equal(integrationPath('google-analytics'), '/admin/apps/google-analytics')
  assert.equal(integrationPath('google-workspace'), '/admin/apps/integrations/google-workspace')
})

test('each card opens the address its integration page answers', () => {
  for (const slug of INTEGRATION_SLUGS) {
    assert.equal(integrationPath(slug), integrationPagePath(slug), slug)
  }
})

test('every supported locale has copy for each displayed integration group and card', () => {
  const locales = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']
  for (const locale of locales) {
    const catalog = JSON.parse(readSource(`../src/i18n/locales/${locale}/apps.json`)) as AppsCatalog
    for (const group of INTEGRATION_GROUPS) {
      assert.equal(typeof catalog.integrations?.groups?.[group.id], 'string', `${locale}: ${group.id}`)
      for (const item of group.items) {
        const copy = catalog.integrations?.items?.[item.slug]
        assert.equal(typeof copy?.name, 'string', `${locale}: ${item.slug} name`)
        assert.equal(typeof copy?.description, 'string', `${locale}: ${item.slug} description`)
      }
    }
  }
})

test('Apps keeps Integrations and the full catalogue as two localized tiers', () => {
  const page = readSource('../src/pages/AppsPage.tsx')
  const shelf = readSource('../src/components/features/apps/IntegrationsShelf.tsx')
  const catalogue = readSource('../src/components/features/apps/AppsCatalogue.tsx')
  const cards = readSource('../src/components/features/apps/useIntegrationCards.ts')
  const filters = readSource('../src/components/features/apps/useAppCatalogue.ts')
  assert.match(page, /useTabParam\('tier', APP_TIERS, 'integrations', \{ clears: \['filter'\] \}\)/)
  assert.match(page, /<IntegrationsShelf onBrowseAll=/)
  assert.match(shelf, /useIntegrationCards\(/)
  assert.match(cards, /integrations\.groups/)
  assert.match(cards, /integrations\.items/)
  assert.match(catalogue, /useAppCatalogue\(/)
  assert.match(filters, /useTabParam\('filter', APP_FILTER_ORDER, storedFilter\)/)
  // PageBody already renders SectionLinks once for /admin/apps; AppsCatalogue must not duplicate it.
  assert.doesNotMatch(catalogue, /<SectionLinks\b/)
})
