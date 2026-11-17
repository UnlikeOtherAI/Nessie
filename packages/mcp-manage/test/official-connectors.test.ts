import assert from 'node:assert/strict'
import test from 'node:test'

import { McpAuthError } from '@nessie/mcp-client'
import type { PinnedFetch } from '@nessie/runtime'
import { ODOO_CONNECTION_FIELDS, parseConnectionFieldValues } from '@nessie/schemas'
import { callFirstPartyTool, firstPartyToolClass, firstPartyToolDescriptors, probeFirstPartyConnection } from '../src/first-party-providers.js'
import { sealConnectionCredential } from '../src/connection-fields.js'

const token = 'synthetic-api-key'
const odoo = sealConnectionCredential({ baseUrl: 'https://odoo.example.com:8443', database: 'DemoDB' }, token)
const wire = (status = 200, data: unknown = { ok: true }) => {
  const seen: Array<{ url: string; init: RequestInit }> = []
  const fetchImpl: PinnedFetch = async (url, init) => {
    seen.push({ url: String(url), init: init as RequestInit })
    return new Response(JSON.stringify(data), { status })
  }
  return { seen, http: { fetchImpl, resolveHost: async () => ['93.184.216.34'] } }
}

test('official provider manifests contain read tools classified for existing per-agent grants', () => {
  for (const provider of ['odoo', 'google-analytics'] as const) {
    const tools = firstPartyToolDescriptors({ provider })
    assert.ok(tools.length >= 4)
    assert.equal(new Set(tools.map(tool => tool.name)).size, tools.length)
    for (const tool of tools) {
      assert.deepEqual(firstPartyToolClass({ provider }, tool), { provider, effect: 'read' })
      assert.equal(tool.annotations?.readOnlyHint, true)
      assert.equal(tool.inputSchema.additionalProperties, false)
    }
  }
})

test('Odoo rejects credential-bearing URLs, paths and malformed configuration before use', () => {
  for (const baseUrl of ['http://odoo.example.com', 'https://user:pass@odoo.example.com', 'https://odoo.example.com/api',
    'https://odoo.example.com/?key=secret', 'https://odoo.example.com/#secret', 'not-a-url']) {
    assert.equal(parseConnectionFieldValues(ODOO_CONNECTION_FIELDS, { baseUrl }).success, false)
  }
  assert.deepEqual(parseConnectionFieldValues(ODOO_CONNECTION_FIELDS,
    { baseUrl: 'https://ODOO.example.com:8443/', database: 'DemoDB' }),
  { success: true, values: { baseUrl: 'https://odoo.example.com:8443', database: 'DemoDB' } })
})

test('Odoo sends JSON-2 reads only to the sealed destination and preserves the database', async () => {
  const mock = wire(200, [{ id: 7, name: 'Synthetic customer' }])
  const result = await callFirstPartyTool({ provider: 'odoo' }, 'records_search', {
    model: 'res.partner', fields: ['name'], domain: [['is_company', '=', true]], limit: 2,
  }, { accessToken: odoo, tenant: null, http: mock.http })
  assert.equal(result.success, true)
  assert.equal(mock.seen[0].url, 'https://odoo.example.com:8443/json/2/res.partner/search_read')
  const headers = new Headers(mock.seen[0].init.headers)
  assert.equal(headers.get('Authorization'), `Bearer ${token}`)
  assert.equal(headers.get('X-Odoo-Database'), 'DemoDB')
  assert.equal(mock.seen[0].init.redirect, 'manual')
  assert.deepEqual(JSON.parse(String(mock.seen[0].init.body)), {
    fields: ['name'], domain: [['is_company', '=', true]], limit: 2, offset: 0,
  })
  assert.equal(result.output.includes(token), false)
})

test('Odoo tool handlers build discovery, metadata, direct read and count requests', async () => {
  const cases = [
    ['connection_info', {}, 'res.users/context_get', {}],
    ['models_list', { name: 'Sales' }, 'ir.model/search_read', { domain: [['name', 'ilike', 'Sales']], fields: ['model', 'name'], limit: 100, offset: 0, order: 'model asc' }],
    ['fields_get', { model: 'sale.order', fields: ['name'] }, 'sale.order/fields_get', { allfields: ['name'], attributes: ['string', 'type', 'relation', 'selection', 'required', 'readonly'] }],
    ['records_read', { model: 'sale.order', ids: [7], fields: ['name'] }, 'sale.order/read', { ids: [7], fields: ['name'] }],
    ['records_count', { model: 'sale.order' }, 'sale.order/search_count', { domain: [] }],
  ] as const
  for (const [name, args, path, body] of cases) {
    const mock = wire()
    assert.equal((await callFirstPartyTool({ provider: 'odoo' }, name, args, { accessToken: odoo, tenant: null, http: mock.http })).success, true)
    assert.equal(mock.seen[0].url, `https://odoo.example.com:8443/json/2/${path}`)
    assert.deepEqual(JSON.parse(String(mock.seen[0].init.body)), body)
  }
})

test('model arguments cannot replace credentials, destinations or invoke arbitrary methods', async () => {
  const mock = wire()
  for (const args of [
    { model: 'res.partner', fields: ['name'], method: 'unlink' },
    { model: '../res.partner', fields: ['name'] },
    { model: 'res.partner', fields: ['name'], accessToken: 'replacement' },
    { model: 'res.partner', fields: ['name'], url: 'https://attacker.example.com' },
    { model: 'res.partner', fields: ['name'], domain: "__import__('os')" },
    { model: 'res.partner', fields: ['name'], limit: 101 },
  ]) assert.equal((await callFirstPartyTool({ provider: 'odoo' }, 'records_search', args, { accessToken: odoo, tenant: null, http: mock.http })).success, false)
  assert.equal((await callFirstPartyTool({ provider: 'odoo' }, 'unlink', {}, { accessToken: odoo, tenant: null, http: mock.http })).success, false)
  assert.equal(mock.seen.length, 0)
})

test('Odoo probes require no Xero tenant and unsafe DNS destinations never receive a key', async () => {
  const mock = wire(200, { uid: 7 })
  const result = await probeFirstPartyConnection({
    source: { provider: 'odoo' }, instance: { credentialRef: 'secret_synthetic', transportConfig: {} },
    secretResolver: { resolve: async () => odoo }, http: mock.http,
  })
  assert.equal(result.ok, true)
  const blocked = await callFirstPartyTool({ provider: 'odoo' }, 'connection_info', {}, {
    accessToken: odoo, tenant: null, http: { ...mock.http, resolveHost: async () => ['127.0.0.1'] },
  })
  assert.equal(blocked.success, false)
  assert.equal(mock.seen.length, 1)
})

test('GA4 discovers accounts, supports pagination and pins Google Admin API origin', async () => {
  const mock = wire(200, { accountSummaries: [], nextPageToken: 'next' })
  const result = await callFirstPartyTool({ provider: 'google-analytics' }, 'accounts_list', { pageToken: 'page/+=' },
    { accessToken: token, tenant: null, http: mock.http })
  assert.equal(result.success, true)
  const url = new URL(mock.seen[0].url)
  assert.equal(url.origin + url.pathname, 'https://analyticsadmin.googleapis.com/v1beta/accountSummaries')
  assert.equal(url.searchParams.get('pageToken'), 'page/+=')
  assert.equal(new Headers(mock.seen[0].init.headers).get('Authorization'), `Bearer ${token}`)
})

test('GA4 builds custom-metric reports, filters, ordering, quota and pagination', async () => {
  const mock = wire(200, { rows: [], rowCount: 0 })
  const result = await callFirstPartyTool({ provider: 'google-analytics' }, 'report_run', {
    propertyId: '123', dimensions: ['customEvent:campaign'], metrics: ['activeUsers'],
    startDate: '7daysAgo', endDate: 'yesterday', offset: 50, limit: 20,
    dimensionFilter: { fieldName: 'country', value: 'Czechia' },
    orderBy: { field: 'activeUsers', kind: 'metric', descending: true },
  }, { accessToken: token, tenant: null, http: mock.http })
  assert.equal(result.success, true)
  assert.equal(mock.seen[0].url, 'https://analyticsdata.googleapis.com/v1beta/properties/123:runReport')
  assert.deepEqual(JSON.parse(String(mock.seen[0].init.body)), {
    dimensions: [{ name: 'customEvent:campaign' }], metrics: [{ name: 'activeUsers' }], limit: '20',
    returnPropertyQuota: true, dimensionFilter: { filter: { fieldName: 'country', stringFilter: {
      matchType: 'EXACT', value: 'Czechia', caseSensitive: false,
    } } }, dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }], offset: '50',
    orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
  })
})

test('GA4 metadata and realtime tools use fixed Data API paths', async () => {
  const mock = wire()
  for (const [name, args] of [
    ['metadata_get', { propertyId: '123' }],
    ['realtime_report_run', { propertyId: '123', metrics: ['activeUsers'] }],
  ] as const) assert.equal((await callFirstPartyTool({ provider: 'google-analytics' }, name, args,
    { accessToken: token, tenant: null, http: mock.http })).success, true)
  assert.equal(mock.seen[0].url, 'https://analyticsdata.googleapis.com/v1beta/properties/123/metadata')
  assert.equal(mock.seen[1].url, 'https://analyticsdata.googleapis.com/v1beta/properties/123:runRealtimeReport')
  for (const args of [{ propertyId: '../123', metrics: ['activeUsers'] },
    { propertyId: '123', metrics: ['activeUsers'], url: 'https://attacker.example.com' }]) {
    assert.equal((await callFirstPartyTool({ provider: 'google-analytics' }, 'realtime_report_run', args,
      { accessToken: token, tenant: null, http: mock.http })).success, false)
  }
  assert.equal(mock.seen.length, 2)
})

test('only 401 invokes credential recovery; errors and oversized bodies never expose provider text', async () => {
  for (const provider of ['odoo', 'google-analytics'] as const) {
    const name = provider === 'odoo' ? 'connection_info' : 'accounts_list'
    const accessToken = provider === 'odoo' ? odoo : token
    await assert.rejects(callFirstPartyTool({ provider }, name, {}, {
      accessToken, tenant: null, http: wire(401, { secret: token }).http,
    }), McpAuthError)
    for (const status of [302, 403, 429, 500]) {
      const result = await callFirstPartyTool({ provider }, name, {}, {
        accessToken, tenant: null, http: wire(status, { secret: token }).http,
      })
      assert.equal(result.success, false)
      assert.equal(result.output.includes(token), false)
    }
    const huge = await callFirstPartyTool({ provider }, name, {}, { accessToken, tenant: null,
      http: wire(200, { text: 'x'.repeat(2 * 1024 * 1024) }).http })
    assert.equal(huge.success, false)
  }
})

test('official probes distinguish credential rejection from access refusal without exposing provider diagnostics', async () => {
  for (const provider of ['odoo', 'google-analytics'] as const) {
    for (const status of [401, 403] as const) {
      const probe = await probeFirstPartyConnection({ source: { provider },
        instance: { credentialRef: 'secret_synthetic', transportConfig: {} },
        secretResolver: { resolve: async () => provider === 'odoo' ? odoo : token },
        http: wire(status, { error: token }).http,
      })
      assert.equal(probe.ok, false)
      assert.equal(probe.authStatusCode, status)
      assert.equal(probe.error?.includes(token), false)
    }
  }
})
