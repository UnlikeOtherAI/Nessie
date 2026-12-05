import assert from 'node:assert/strict'
import test from 'node:test'

import type { NessieAppEntry } from '@nessie/nessie-apps'
import { loadNessieAppManifest } from '@nessie/nessie-apps/load'
import {
  appTrustState,
  DEEPCRM_CATALOG_ID,
  GOOGLE_ANALYTICS_CATALOG_ID,
  ODOO_CATALOG_ID,
  SHOPIFY_ADMIN_CATALOG_ID,
  XERO_CATALOG_ID,
} from '@nessie/schemas'
import { XERO_OAUTH_AUTHORIZATION_URL, XERO_OAUTH_SCOPES, XERO_OAUTH_TOKEN_URL } from '@nessie/xero-connect'

import { firstPartySourceOf, presentAppSummary, type StoreCatalogRow } from '../src/index.js'
import { mapOwnedCatalogFields, selectCatalogRemote } from '../src/owned-catalog/mapping.js'
import { nessieAppRowHash, nessieAppRowMaterial } from '../src/nessie-apps/row-material.js'

/**
 * What each kind of manifest entry writes to its catalogue row, without a
 * database: a connector exactly as the owned catalogue maps a public row, an
 * API app with its definition on the transport, and Nessie's own connectors
 * and products as the seeds they replaced wrote them.
 */

const MANIFEST = loadNessieAppManifest()
const CONTEXT = { deepCrmMcpUrl: 'https://crm.example.com/mcp' }
const entry = (slug: string): NessieAppEntry => {
  const found = MANIFEST.entries.find((candidate) => candidate.slug === slug)
  assert.ok(found, slug)
  return found
}
const rowOf = (slug: string) => nessieAppRowMaterial(entry(slug), CONTEXT)

/** The row as the store presenter would read it after the sync. */
const presented = (slug: string) => {
  const { material, listing } = rowOf(slug)
  const row = {
    id: entry(slug).catalogId, registryName: null, name: slug, slug, iconUrl: null, iconAttachmentId: null,
    iconResolvedAt: null, toolCount: null, resourceCount: null, promptCount: null, locked: false, lockedAt: null,
    lockedBy: null, organizationId: null, integratedProducts: [], label: listing.displayName,
    description: listing.shortDescription, protocol: 'http', authMethod: 'none', authConfig: {},
    defaultTransportConfig: {}, distribution: 'remote', status: 'published', visibility: 'public',
    vendor: null, sourceUrl: null, ...material, ...listing,
  } as unknown as StoreCatalogRow
  return presentAppSummary(row, { connectionStatuses: [], locks: [], serverUnreachable: false })
}

test('a connector row is the owned catalogue\'s own mapping of its remote, with Nessie\'s provenance', () => {
  const connectors = MANIFEST.entries.filter((candidate) => candidate.kind === 'connector')
  assert.ok(connectors.length >= 69)
  for (const connector of connectors) {
    const remote = selectCatalogRemote(connector)
    assert.ok(remote, connector.slug)
    const mapped = mapOwnedCatalogFields(connector, remote)
    const { material, listing, remote: isRemote } = nessieAppRowMaterial(connector, CONTEXT)
    assert.equal(isRemote, true)
    assert.deepEqual(
      [material?.protocol, material?.authMethod, material?.authConfig, material?.defaultTransportConfig],
      [mapped.protocol, mapped.authMethod, mapped.authConfig, mapped.defaultTransportConfig], connector.slug)
    assert.deepEqual([listing.nessieAppKind, listing.appSource, listing.trustLevel, listing.moderationState],
      ['connector', 'nessie', 'verified', 'approved'])
    assert.equal(listing.primaryCategory, mapped.primaryCategory)
    // Every connector names its Apps category; none falls back to the mapping's default.
    assert.equal(listing.primaryCategory, connector.metadata.categories[0], connector.slug)
  }
})

test('a Nessie connector reads as reviewed by Nessie, and every other kind as made by Nessie', () => {
  for (const candidate of MANIFEST.entries) {
    const app = presented(candidate.slug)
    assert.equal(app.nessieApp, candidate.kind)
    assert.equal(appTrustState(app), candidate.kind === 'connector' ? 'reviewed' : 'made', candidate.slug)
  }
})

test('a customer-address connector keeps its template and asks its fields before connecting', () => {
  for (const slug of ['servicenow', 'microsoft-dynamics-365-dataverse', 'snowflake', 'databricks', 'n8n', 'zoho-crm']) {
    const transport = rowOf(slug).material?.defaultTransportConfig as Record<string, unknown>
    assert.equal(transport.url, undefined, slug)
    assert.equal(typeof transport.addressTemplate, 'string', slug)
    const app = presented(slug)
    assert.equal(app.fieldsBeforeConnect, true, slug)
    assert.ok((app.connectionFields ?? []).length > 0, slug)
  }
})

test('an API app\'s row carries its definition, which the api provider reads back', () => {
  const row = rowOf('discord')
  assert.deepEqual([row.material?.protocol, row.material?.authMethod, row.material?.distribution],
    ['http', 'api_key', 'remote'])
  assert.deepEqual(row.material?.authConfig, { method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bot ' })
  const source = firstPartySourceOf(row.material?.defaultTransportConfig)
  assert.equal(source?.provider, 'api')
  assert.deepEqual(source?.app, (entry('discord') as Extract<NessieAppEntry, { kind: 'api' }>).definition)
  // A token in the address is a pasted token to the catalogue's vocabulary.
  assert.equal(rowOf('telegram').material?.authMethod, 'bearer')
  assert.deepEqual(rowOf('zendesk').material?.authConfig, {
    method: 'oauth2', authorizationUrl: 'https://{subdomain}.zendesk.com/oauth/authorizations/new',
    tokenUrl: 'https://{subdomain}.zendesk.com/oauth/tokens', scopes: ['read', 'tickets:write'], resourceIndicator: false,
    clientSource: 'operator_or_instance',
  })
})

test('Shopify Admin publishes a personal app sign-in and a Nessie provider', () => {
  assert.equal(entry('shopify-admin').catalogId, SHOPIFY_ADMIN_CATALOG_ID)
  const row = rowOf('shopify-admin')
  assert.deepEqual(row.material?.defaultTransportConfig, { transport: 'first_party', provider: 'shopify-admin' })
  assert.deepEqual(row.material?.authConfig, { method: 'oauth2', grant: 'client_credentials', scopes: [],
    tokenUrl: 'https://{store}.myshopify.com/admin/oauth/access_token', clientSource: 'operator_or_instance' })
})

test('Xero, Odoo and Google Analytics keep their first-party providers and their catalogue ids', () => {
  assert.deepEqual([entry('xero').catalogId, entry('odoo').catalogId, entry('google-analytics').catalogId,
    entry('deep-crm').catalogId], [XERO_CATALOG_ID, ODOO_CATALOG_ID, GOOGLE_ANALYTICS_CATALOG_ID, DEEPCRM_CATALOG_ID])
  const xero = rowOf('xero').material
  assert.deepEqual(xero?.defaultTransportConfig, { transport: 'first_party', provider: 'xero' })
  // No client on a row every member can read, and no payment, bank, journal or payroll scope.
  assert.deepEqual(xero?.authConfig, { method: 'oauth2', authorizationUrl: XERO_OAUTH_AUTHORIZATION_URL,
    tokenUrl: XERO_OAUTH_TOKEN_URL, scopes: [...XERO_OAUTH_SCOPES], resourceIndicator: false,
    clientSource: 'operator_or_instance' })
  assert.deepEqual(rowOf('odoo').material?.defaultTransportConfig, { transport: 'first_party', provider: 'odoo' })
  assert.deepEqual(rowOf('google-analytics').material?.defaultTransportConfig,
    { transport: 'first_party', provider: 'google-analytics' })
})

test('DeepCRM is a stateless bearer remote at the configured address; the other products keep their own transport', () => {
  const deepCrm = rowOf('deep-crm').material
  assert.deepEqual([deepCrm?.authMethod, deepCrm?.authConfig, deepCrm?.defaultTransportConfig],
    ['bearer', { method: 'bearer' }, { transport: 'http', url: CONTEXT.deepCrmMcpUrl, statelessMcp: true }])
  for (const slug of ['deep-water', 'deepsignal', 'deeptest']) {
    assert.equal(rowOf(slug).material, null, slug)
    assert.equal(rowOf(slug).listing.nessieAppKind, 'product')
  }
  assert.deepEqual(['deep-water', 'deepsignal', 'deeptest'].map((slug) => rowOf(slug).listing.featuredOrder), [1, 2, 3])
})

test('a built-in lists a Nessie connector and connects on its Integrations page', () => {
  const gmail = rowOf('gmail').material
  assert.deepEqual([gmail?.distribution, gmail?.defaultTransportConfig], ['builtin', { transport: 'builtin',
    integration: 'google-workspace', googleCapabilities: ['gmail.read', 'gmail.compose', 'gmail.send', 'gmail.modify'] }])
  assert.equal(presented('gmail').distribution, 'builtin')
})

test('a Google product carries its permissions on its transport, where the Apps page checks them per request', () => {
  assert.deepEqual(rowOf('google-drive').material?.defaultTransportConfig,
    { transport: 'builtin', integration: 'google-workspace', googleCapabilities: ['drive.read'] })
  assert.deepEqual(rowOf('google-sheets').material?.defaultTransportConfig,
    { transport: 'builtin', integration: 'google-workspace', googleCapabilities: ['sheets.read', 'sheets.write'] })
  assert.deepEqual(rowOf('slack').material?.defaultTransportConfig, { transport: 'builtin', integration: 'slack' })
  // The permissions are connection material, never store copy.
  assert.equal(JSON.stringify(rowOf('google-drive').listing).includes('drive.read'), false)
})

test('the hash moves with the content and only with it', () => {
  const discord = rowOf('discord')
  assert.equal(nessieAppRowHash(discord), nessieAppRowHash(rowOf('discord')))
  assert.notEqual(nessieAppRowHash(discord),
    nessieAppRowHash({ ...discord, listing: { ...discord.listing, shortDescription: 'Changed.' } }))
  assert.notEqual(nessieAppRowHash(rowOf('deep-crm')),
    nessieAppRowHash(nessieAppRowMaterial(entry('deep-crm'), { deepCrmMcpUrl: 'https://other.example.com/mcp' })))
})
