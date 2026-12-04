import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { MANIFEST } from './definitions.js'

/**
 * Every service in the supported list (docs/plans/2026-11-17-supported-apps/
 * services.json) is exactly one manifest file. A service still being built
 * would be named here until its file lands; none is.
 */
const PENDING = new Set<string>()

const services = (JSON.parse(readFileSync(new URL('../../../docs/plans/2026-11-17-supported-apps/services.json',
  import.meta.url), 'utf8')) as { connectors: Array<{ slug: string }> }).connectors.map((service) => service.slug)

test('every supported service has exactly one manifest file, except the pending ones', () => {
  assert.equal(services.length, 100)
  const slugs = MANIFEST.entries.map((entry) => entry.slug)
  for (const slug of services) {
    const count = slugs.filter((candidate) => candidate === slug).length
    assert.equal(count, PENDING.has(slug) ? 0 : 1, `${slug}: ${count} manifest files`)
  }
  for (const slug of PENDING) assert.ok(services.includes(slug), `${slug} is pending but not a supported service`)
})

test('the original service list includes 66 vendor connectors and Stripe’s native connection', () => {
  const kinds = (kind: string) => MANIFEST.entries.filter((entry) => entry.kind === kind).map((entry) => entry.slug)
  const listed = new Set(services)
  assert.equal(kinds('connector').filter((slug) => listed.has(slug)).length, 66)
  assert.equal(kinds('api').length, 17)
  assert.deepEqual(kinds('builtin').sort(), ['gmail', 'google-calendar', 'google-docs', 'google-drive', 'google-meet',
    'google-sheets', 'google-slides', 'microsoft-excel', 'microsoft-teams', 'onedrive', 'outlook-calendar',
    'outlook-mail', 'sharepoint', 'slack'])
  assert.deepEqual(kinds('first_party').sort(), ['google-analytics', 'odoo', 'shopify-admin', 'stripe', 'xero'])
  assert.deepEqual(kinds('product').sort(), ['deep-crm', 'deep-water', 'deepsignal', 'deeptest'])
})
