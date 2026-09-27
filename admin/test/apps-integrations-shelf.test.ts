import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { INTEGRATION_SLUGS } from '@nessie/schemas'

import {
  INTEGRATION_GROUPS,
  integrationPath,
} from '../src/components/features/apps/integrations-shelf.js'
import { integrationPath as integrationPagePath } from '../src/pages/admin/integrations/integrations.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

// The slugs are a contract with the service pages that answer them
// (docs/plans/2026-09-26-admin-ux-overhaul-build.md, "Boundaries decided up
// front"): a card that links anywhere else is a card to nowhere.
test('the Integrations shelf links the ten agreed services, each once', () => {
  assert.deepEqual([...INTEGRATION_SLUGS].sort(), [
    'cloud-browser', 'deep-water', 'github', 'google-workspace', 'jira',
    'linear', 'local-ai', 'microsoft-365', 'slack', 'trello',
  ])
  const shelved = INTEGRATION_GROUPS.flatMap((group) => group.items.map((item) => item.slug))
  assert.deepEqual([...shelved].sort(), [...INTEGRATION_SLUGS].sort(), 'every slug has one card')
  assert.equal(integrationPath('google-workspace'), '/admin/apps/integrations/google-workspace')
})

test('each card opens the address its integration page answers', () => {
  // A component may not import a page module, so the shelf spells the path
  // itself; it must never drift from the pages' own helper.
  for (const slug of INTEGRATION_SLUGS) {
    assert.equal(integrationPath(slug), integrationPagePath(slug), slug)
  }
})

test('the shelf is grouped by purpose, in the plan’s order', () => {
  assert.deepEqual(
    INTEGRATION_GROUPS.map((group) => group.label),
    ['Mail and calendar', 'Chat', 'Tickets and code', 'Browsers', 'AI'],
  )
})

test('no card names the infrastructure behind a service', () => {
  for (const item of INTEGRATION_GROUPS.flatMap((group) => group.items)) {
    assert.doesNotMatch(`${item.name} ${item.description}`, /Browserbase|Ollama|MCP|IMAP|OAuth|Ledger/u)
  }
})

test('Apps is two tiers in one strip, and All apps keeps its own filter', () => {
  const page = readSource('../src/pages/AppsPage.tsx')
  const catalogue = readSource('../src/components/features/apps/AppsCatalogue.tsx')
  assert.match(page, /useTabParam\('tier', APP_TIERS, 'integrations', \{ clears: \['filter'\] \}\)/)
  assert.match(page, /<IntegrationsShelf onBrowseAll=/)
  assert.match(catalogue, /useTabParam\('filter', APP_FILTER_ORDER, storedFilter\)/)
})
