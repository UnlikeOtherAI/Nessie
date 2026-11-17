import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { MANIFEST } from './definitions.js'

/**
 * Every service in the supported list (docs/plans/2026-11-17-supported-apps/
 * services.json) is exactly one manifest file, except the ones other tranches
 * are building through today's built-in rows and API definitions; those are
 * converted into manifest files when they land, and leave this list then.
 */
const PENDING = new Set([
  'google-drive', 'google-docs', 'google-sheets', 'google-slides', 'outlook-calendar', 'microsoft-teams', 'onedrive',
  'sharepoint', 'microsoft-excel', 'slack', 'twilio', 'whatsapp-business', 'google-ads',
])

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

test('the manifest kinds match the plan: 67 connectors, 14 API apps and the listed built-ins', () => {
  const kinds = (kind: string) => MANIFEST.entries.filter((entry) => entry.kind === kind).map((entry) => entry.slug)
  const listed = new Set(services)
  assert.equal(kinds('connector').filter((slug) => listed.has(slug)).length, 67)
  assert.equal(kinds('api').length, 14)
  assert.deepEqual(kinds('builtin').sort(), ['gmail', 'google-calendar', 'google-meet', 'outlook-mail'])
  assert.deepEqual(kinds('first_party').sort(), ['google-analytics', 'odoo', 'xero'])
  assert.deepEqual(kinds('product').sort(), ['deep-crm', 'deep-water', 'deepsignal', 'deeptest'])
})
