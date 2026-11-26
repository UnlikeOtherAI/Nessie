import assert from 'node:assert/strict'
import test from 'node:test'

import { McpAuthError } from '@nessie/mcp-client'
import type { PinnedFetch } from '@nessie/runtime'
import { CONNECTOR_ACCOUNT_IDS, ODOO_CONNECTION_FIELDS, parseConnectionFieldValues } from '@nessie/schemas'
import {
  callFirstPartyTool, connectorToolInMode, firstPartyToolClass, firstPartyToolClassFromMetadata,
  firstPartyToolDescriptors, probeFirstPartyConnection,
} from '../src/first-party-providers.js'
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

test('every official connector write carries the same approval class through registry storage', () => {
  for (const provider of ['odoo', 'google-analytics', 'stripe'] as const) {
    const tools = firstPartyToolDescriptors({ provider })
    assert.equal(new Set(tools.map(tool => tool.name)).size, tools.length)
    for (const tool of tools) {
      const read = /^(admin|data)_(alpha|beta)_/.test(tool.name)
        ? /^(list|get\w*|batchGet|checkCompatibility|query|(?:batchR|r)un[A-Z]\w*|searchChangeHistoryEvents)$/
          .test(tool.name.split('_').at(-1)!)
        : tool.name.startsWith('api_') ? tool.name.startsWith('api_Get')
          : /_(list|get|read|search|count|run|info)$/.test(tool.name)
      const classification = { provider, effect: read ? 'read' : 'write' }
      assert.deepEqual(firstPartyToolClass({ provider }, tool), classification, tool.name)
      assert.deepEqual(firstPartyToolClassFromMetadata({ firstParty: classification }), classification)
      assert.equal(tool.annotations?.readOnlyHint, read)
      assert.equal(tool.annotations?.destructiveHint, !read)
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
    ['models_list', { name: 'Sales' }, 'ir.model/search_read', { domain: ['|', ['model', 'ilike', 'Sales'], ['name', 'ilike', 'Sales']], fields: ['model', 'name'], limit: 100, offset: 0, order: 'model asc' }],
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

test('Odoo Full discovers installed public methods using the selected model and database', async () => {
  const mock = wire(200, { model: 'sale.order', methods: {
    action_confirm: { signature: '(self)', module: 'sale' }, _private: {}, action_cancel: { signature: '(self)' },
  } })
  const read = (args: unknown) => callFirstPartyTool({ provider: 'odoo' }, 'methods_list', args,
    { accessToken: odoo, tenant: null, http: mock.http })
  const first = await read({ model: 'sale.order', limit: 1 })
  assert.equal(first.success, true, first.output)
  assert.deepEqual(JSON.parse(first.output), { model: 'sale.order', methods: [
    { name: 'action_cancel', signature: '(self)', module: null }], nextOffset: 1 })
  const last = await read({ model: 'sale.order', method: 'action_confirm' })
  assert.deepEqual(JSON.parse(last.output), { model: 'sale.order', methods: [
    { name: 'action_confirm', signature: '(self)', module: 'sale' }], nextOffset: null })
  assert.equal((await read({ model: '../sale.order' })).success, false)
  assert.equal(mock.seen.length, 2)
  assert.equal(mock.seen[0].url, 'https://odoo.example.com:8443/doc-bearer/sale.order.json')
  assert.equal(new Headers(mock.seen[0].init.headers).get('X-Odoo-Database'), 'DemoDB')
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

test('GA4 distinguishes missing consent, a disabled API and property access', async () => {
  for (const [reason, message] of [
    ['ACCESS_TOKEN_SCOPE_INSUFFICIENT', /additional OAuth permission/],
    ['SERVICE_DISABLED', /enabled in the OAuth client/],
    ['PERMISSION_DENIED', /Analytics role/],
  ] as const) {
    const { http } = wire(403, { error: { message: token, details: [
      { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, metadata: { diagnostic: token } },
    ] } })
    const result = await callFirstPartyTool({ provider: 'google-analytics' }, 'accounts_list', {},
      { accessToken: token, tenant: null, http })
    assert.equal(result.success, false)
    assert.match(result.output, message)
    assert.equal(result.output.includes(token), false)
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

test('Odoo writes send explicit records to the sealed model and propagate permission denial', async () => {
  const variants = [
    ['records_create', { records: [{ name: 'Shop' }] }, 'create', { vals_list: [{ name: 'Shop' }] }],
    ['records_update', { ids: [7], values: { active: false } }, 'write', { ids: [7], vals: { active: false } }],
    ['records_delete', { ids: [7] }, 'unlink', { ids: [7] }],
  ] as const
  for (const [tool, args, method, body] of variants) {
    const mock = wire(403)
    const result = await callFirstPartyTool({ provider: 'odoo' }, tool, { model: 'res.partner', ...args },
      { accessToken: odoo, tenant: null, http: mock.http })
    assert.equal(result.authStatusCode, 403)
    assert.equal(mock.seen[0].url, `https://odoo.example.com:8443/json/2/res.partner/${method}`)
    assert.deepEqual(JSON.parse(String(mock.seen[0].init.body)), body)
  }
})

test('GA4 settings use fixed paths and update masks derived from the supplied editable fields', async () => {
  const mock = wire()
  const editConsent = JSON.stringify({ token, analyticsScopes: ['https://www.googleapis.com/auth/analytics.edit'] })
  const call = (tool: string, args: unknown) => callFirstPartyTool({ provider: 'google-analytics' }, tool, args,
    { accessToken: editConsent, tenant: null, http: mock.http })
  for (const changes of [{}, { name: 'properties/2' }, { updateMask: '*' }]) {
    assert.equal((await call('property_update', { propertyId: '1', changes })).success, false)
  }
  assert.equal(mock.seen.length, 0)
  await call('key_event_update', { propertyId: '1', resourceId: '12', changes: { countingMethod: 'ONCE_PER_EVENT' } })
  assert.equal(mock.seen[0].url, 'https://analyticsadmin.googleapis.com/v1beta/properties/1/keyEvents/12?updateMask=countingMethod')
  assert.equal(mock.seen[0].init.method, 'PATCH')
  assert.deepEqual(JSON.parse(String(mock.seen[0].init.body)), { countingMethod: 'ONCE_PER_EVENT' })
  await call('custom_metric_archive', { propertyId: '1', resourceId: '13' })
  assert.equal(new URL(mock.seen[1].url).pathname, '/v1beta/properties/1/customMetrics/13:archive')
  assert.equal(mock.seen[1].init.method, 'POST')
})

test('GA4 Full binds batch, pivot and compatibility queries to the selected property and read scope', async () => {
  const mock = wire(200, { reports: [] })
  const report = { dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }], dimensions: [{ name: 'country' }],
    metrics: [{ name: 'activeUsers' }], metricFilter: { filter: { fieldName: 'activeUsers',
      numericFilter: { operation: 'GREATER_THAN', value: { int64Value: '1' } } } } }
  const connection = { accessToken: token, tenant: null, http: mock.http }
  for (const [method, body] of [
    ['batchRunReports', { requests: [report] }],
    ['runPivotReport', { ...report, pivots: [{ fieldNames: ['country'], limit: '5' }] }],
    ['checkCompatibility', { metrics: [{ name: 'activeUsers' }], dimensions: [{ name: 'country' }] }],
  ] as const) {
    const result = await callFirstPartyTool({ provider: 'google-analytics' }, 'data_beta_properties_' + method,
      { property: 'properties/123', body }, connection)
    assert.equal(result.success, true, result.output)
    assert.equal(mock.seen.at(-1)?.url, 'https://analyticsdata.googleapis.com/v1beta/properties/123:' + method)
    assert.deepEqual(JSON.parse(String(mock.seen.at(-1)?.init.body)), body)
  }
  const invalid = await callFirstPartyTool({ provider: 'google-analytics' }, 'data_beta_properties_batchRunReports',
    { property: 'properties/123', body: { requests: [{ alternateEndpoint: 'invalid' }] } }, connection)
  assert.equal(invalid.success, false)
  assert.equal(mock.seen.length, 3)
})

test('GA4 filters partial grants and omits Measurement Protocol credentials from Full output', async () => {
  const mock = wire(200, { measurementProtocolSecrets: [{ name: 'test', secretValue: 'private-fixture' }] })
  const call = (tool: string, scope: string, args: object) => callFirstPartyTool({ provider: 'google-analytics' }, tool, args, {
    accessToken: JSON.stringify({ token, analyticsScopes: ['https://www.googleapis.com/auth/' + scope] }), tenant: null, http: mock.http,
  })
  assert.equal((await call('property_update', 'analytics.readonly', { propertyId: '1', changes: { displayName: 'test' } })).success, false)
  assert.equal((await call('report_run', 'analytics.edit', { propertyId: '1', metrics: ['activeUsers'],
    startDate: '7daysAgo', endDate: 'today' })).success, false)
  assert.equal(mock.seen.length, 0)
  const read = await call('admin_beta_properties_streams_measurementSecrets_list', 'analytics.edit',
    { parent: 'properties/1/dataStreams/2' })
  assert.equal(read.success, true, read.output)
  assert.deepEqual(JSON.parse(read.output), { measurementProtocolSecrets: [{ name: 'test' }] })
  assert.equal(new Headers(mock.seen[0].init.headers).get('Authorization'), 'Bearer ' + token)
})

test('Stripe keeps retry identity in the header and payment secrets out of tool results', async () => {
  const mock = wire(200, { id: 'pi_1', client_secret: token, status: 'requires_payment_method' })
  const call = (args: unknown) => callFirstPartyTool({ provider: 'stripe' }, 'payment_intents_create', args,
    { accessToken: 'rk_test_fixture', tenant: null, http: mock.http })
  const values = { amount: 1250, currency: 'usd' }
  assert.equal((await call({ values })).success, false)
  assert.equal((await call({ idempotencyKey: 'order-001', values: { ...values, confirm: true } })).success, false)
  assert.equal(mock.seen.length, 0)
  const result = await call({ idempotencyKey: 'order-001', values })
  assert.equal(mock.seen[0].url, 'https://api.stripe.com/v1/payment_intents')
  assert.equal(new Headers(mock.seen[0].init.headers).get('Idempotency-Key'), 'order-001')
  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(mock.seen[0].init.body))), { amount: '1250', currency: 'usd',
    'automatic_payment_methods[enabled]': 'true', 'automatic_payment_methods[allow_redirects]': 'never' })
  assert.deepEqual(JSON.parse(result.output), { id: 'pi_1', status: 'requires_payment_method' })
})

test('Stripe checks the resolved key on every call and sends no live writes, before transport', async () => {
  const mock = wire(200, { id: 'acct_test' })
  const source = { provider: 'stripe' } as const
  const args = { idempotencyKey: 'refund-001', values: { payment_intent: 'pi_1' } }
  for (const key of ['rk_live_fixture', 'sk_live_fixture', 'rk_unknown_fixture', 'pk_test_fixture', 'sk_test_fixture']) {
    const result = await callFirstPartyTool(source, 'refunds_create', args, { accessToken: key, tenant: null, http: mock.http })
    assert.equal(result.success, false)
  }
  assert.equal(mock.seen.length, 0)
  assert.equal((await callFirstPartyTool(source, 'account_get', {}, {
    accessToken: 'rk_live_fixture', tenant: null, http: mock.http,
  })).success, true)
  assert.equal(mock.seen[0].init.method, 'GET')
  assert.equal((await callFirstPartyTool(source, 'refunds_create', args, {
    accessToken: 'rk_test_fixture', tenant: null, http: mock.http,
  })).success, true)
  assert.equal(mock.seen[1].init.method, 'POST')
})

test('Stripe Basic lists filter on the server, allow free prices and can build a sendable invoice', async () => {
  const mock = wire(200, { object: 'list', has_more: false, data: [{ id: 'in_1', created: 1, due_date: 2, amount_remaining: 0,
    hosted_invoice_url: 'https://invoice.stripe.com/secret' }] })
  const call = (name: string, args: object) => callFirstPartyTool({ provider: 'stripe' }, name, args,
    { accessToken: 'rk_test_fixture', tenant: null, http: mock.http })
  const listed = await call('invoices_list', { customer: 'cus_1', status: 'open', created_gte: 1_700_000_000, limit: 10 })
  const query = new URL(mock.seen[0].url).searchParams
  assert.deepEqual(Object.fromEntries(query), { limit: '10', 'created[gte]': '1700000000', status: 'open', customer: 'cus_1' })
  assert.deepEqual(JSON.parse(listed.output), { has_more: false, data: [{ id: 'in_1', created: 1, due_date: 2, amount_remaining: 0 }] })
  await call('customers_list', { email: 'buyer@example.com' })
  assert.equal(new URL(mock.seen[1].url).searchParams.get('email'), 'buyer@example.com')
  assert.equal((await call('customers_list', { status: 'open' })).success, false)
  assert.equal((await call('prices_create', { idempotencyKey: 'free-price-1',
    values: { product: 'prod_1', currency: 'usd', unit_amount: 0 } })).success, true)
  assert.equal(new URLSearchParams(String(mock.seen.at(-1)?.init.body)).get('unit_amount'), '0')
  for (const name of ['invoices_create', 'invoiceitems_create', 'invoices_finalize']) {
    assert.equal(connectorToolInMode(CONNECTOR_ACCOUNT_IDS.stripe, false, name), true)
  }
  assert.equal(connectorToolInMode(CONNECTOR_ACCOUNT_IDS.stripe, false, 'invoices_void'), false)
})

test('Odoo passes language, time zone and negated text operators through JSON-2 context and domains', async () => {
  const mock = wire(200, [])
  const result = await callFirstPartyTool({ provider: 'odoo' }, 'records_search', {
    model: 'res.partner', fields: ['name'], domain: [['name', 'not ilike', 'test']], context: { lang: 'cs_CZ', tz: 'Europe/Prague' },
  }, { accessToken: odoo, tenant: null, http: mock.http })
  assert.equal(result.success, true)
  const body = JSON.parse(String(mock.seen[0].init.body))
  assert.deepEqual(body.domain, [['name', 'not ilike', 'test']])
  assert.deepEqual(body.context, { lang: 'cs_CZ', tz: 'Europe/Prague' })
  assert.equal((await callFirstPartyTool({ provider: 'odoo' }, 'records_search', {
    model: 'res.partner', fields: ['name'], context: { lang: 'cs_CZ; drop' },
  }, { accessToken: odoo, tenant: null, http: mock.http })).success, false)
})

test('Stripe Full sends nested forms, v2 JSON, pagination and the intended sandbox retry identity', async () => {
  const mock = wire()
  const call = (name: string, args: object, mode = 'test') => callFirstPartyTool({ provider: 'stripe' }, name, args,
    { tenant: null, accessToken: 'rk_' + mode + '_fixture', http: mock.http })
  const args = { idempotencyKey: 'test-renewal', body: {
    customer: 'cus_example', items: [{ price: 'price_monthly', quantity: 2 }], metadata: { department: 'R&D' },
  } }
  assert.equal((await call('api_PostSubscriptions', args, 'live')).success, false)
  assert.equal((await call('api_PostSubscriptions', { ...args, body: { ...args.body, metadata: { 'bad[key]': 'no' } } })).success, false)
  assert.equal(mock.seen.length, 0)
  assert.equal((await call('api_PostSubscriptions', args)).success, true)
  const form = mock.seen[0].init
  assert.equal(new Headers(form.headers).get('Idempotency-Key'), args.idempotencyKey)
  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(form.body))), {
    customer: 'cus_example', 'items[0][price]': 'price_monthly', 'items[0][quantity]': '2', 'metadata[department]': 'R&D',
  })
  const event = { event_name: 'usage', payload: { stripe_customer_id: 'cus_example', value: '1' } }
  assert.equal((await call('api_PostV2BillingMeterEvents', { idempotencyKey: 'test-consumption', body: event })).success, true)
  assert.equal(new Headers(mock.seen[1].init.headers).get('Content-Type'), 'application/json')
  assert.deepEqual(JSON.parse(String(mock.seen[1].init.body)), event)
  assert.equal((await call('api_GetSubscriptions', { status: 'all', starting_after: 'sub_001', limit: 2 }, 'live')).success, true)
  const url = new URL(mock.seen[2].url)
  assert.equal(url.pathname, '/v1/subscriptions')
  assert.deepEqual(Object.fromEntries(url.searchParams), { status: 'all', starting_after: 'sub_001', limit: '2' })
})

test('Stripe Full omits nested credentials from expanded objects and authorizes files before loading', async () => {
  const mock = wire(200, { data: [
    { object: 'apps.secret', name: 'integration', payload: 'fixture' },
    { object: 'issuing.card', number: 'fixture', last4: '1234' },
    { object: 'setup_intent', client_secret: 'fixture', status: 'succeeded' },
  ] })
  const source = { provider: 'stripe' } as const
  const connection = { tenant: null, accessToken: 'rk_live_fixture', http: mock.http }
  const secretList = await callFirstPartyTool(source, 'api_GetAppsSecrets', { scope: { type: 'account' } }, connection)
  assert.equal(secretList.success, true)
  assert.deepEqual(JSON.parse(secretList.output).data, [
    { object: 'apps.secret', name: 'integration' }, { object: 'issuing.card', last4: '1234' },
    { object: 'setup_intent', status: 'succeeded' },
  ])
  const file = '074577f3-a44d-4a6e-a59e-b42d98534a35'
  const args = { body: { file, purpose: 'dispute_evidence' }, idempotencyKey: 'test-upload' }
  let loaded = 0
  const upload = { ...connection, loadAttachment: async (id: string, limits: { maxBytes: number }) => {
    loaded++
    assert.equal(id, file)
    assert.equal(limits.maxBytes, 10 * 1024 * 1024)
    return { kind: 'file' as const, file: { bytes: Uint8Array.of(120), fileName: 'evidence.txt', mime: 'text/plain' } }
  } }
  assert.equal((await callFirstPartyTool(source, 'api_PostFiles', args, upload)).success, false)
  assert.equal(loaded, 0)
  assert.equal((await callFirstPartyTool(source, 'api_PostFiles', args, { ...upload, accessToken: 'rk_test_fixture' })).success, true)
  assert.equal(loaded, 1)
  assert.equal(mock.seen[1].url, 'https://files.stripe.com/v1/files')
  const form = mock.seen[1].init.body
  assert.ok(form instanceof FormData)
  assert.equal(form.get('purpose'), 'dispute_evidence')
  const part = form.get('file')
  assert.ok(part instanceof Blob)
  assert.equal(await part.text(), 'x')
})
