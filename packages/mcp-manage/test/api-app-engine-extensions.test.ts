import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiAppDefinitionSchema, findApiAppDefinition, type ApiAppDefinition } from '@nessie/api-apps'

import { callFirstPartyTool, sealConnectionCredential } from '../src/index.js'
import { buildApiAppRequest, callApiAppTool } from '../src/providers/api-app.js'
import { createStandIn } from './api-app-stand-in.js'

/**
 * The executor's side of the third tranche's extensions, with their refusals:
 * listed objects, a Basic half from a connection field, spaces dropped from a
 * credential, a company id as one base path segment, and an empty success.
 */

const { seen, http, json, reset } = createStandIn()
const woo = (values: Record<string, string>, password: string) => callFirstPartyTool(
  { provider: 'api', definition: 'woocommerce' }, 'orders_list', {},
  { accessToken: sealConnectionCredential(values, password), tenant: null, http })

test('a listed object is built from its declared fields only, with the definition\'s fixed values', () => {
  const quickbooks = findApiAppDefinition('quickbooks-online') as ApiAppDefinition
  const create = quickbooks.operations.find((operation) => operation.name === 'invoice_create')!
  const built = buildApiAppRequest({ baseUrl: 'https://quickbooks.api.intuit.com/v3/company/1' }, create, {
    customer_id: '5', lines: [{ item_id: '2', amount: 10, DetailType: 'DiscountLineDetail', Amount: 999 }],
  })
  assert.deepEqual(built?.body, { CustomerRef: { value: '5' }, Line: [
    { SalesItemLineDetail: { ItemRef: { value: '2' } }, Amount: 10, DetailType: 'SalesItemLineDetail' },
  ] })
  assert.equal(built?.url, 'https://quickbooks.api.intuit.com/v3/company/1/invoice?minorversion=75')
})

test('a WooCommerce user name comes from the sealed fields, and a credential with other whitespace is refused', async () => {
  reset(json(200, []))
  assert.equal((await woo({ storeDomain: 'shop.example.com', userName: 'jana' }, 'aaaa bbbb cccc')).success, true)
  assert.equal(seen[0]?.headers.authorization, `Basic ${Buffer.from('jana:aaaabbbbcccc').toString('base64')}`)
  reset()
  for (const password of ['aaaa\tbbbb', 'aaaa\nbbbb']) {
    const result = await woo({ storeDomain: 'shop.example.com', userName: 'jana' }, password)
    assert.deepEqual([result.success, result.output],
      [false, 'This WooCommerce connection needs its details again. Reconnect WooCommerce.'])
  }
  for (const values of [{ storeDomain: 'shop.example.com' }, { storeDomain: 'shop.example.com', userName: 'ja:na' },
    { storeDomain: 'evil.example.com/x', userName: 'jana' }]) {
    assert.equal((await woo(values, 'secret')).success, false, JSON.stringify(values))
  }
  assert.equal(seen.length, 0)
})

test('an email user name holding a colon never reaches a Basic header', async () => {
  const definition = ApiAppDefinitionSchema.parse({
    ...findApiAppDefinition('woocommerce'),
    connectionFields: [
      { key: 'storeDomain', kind: 'store_domain', pattern: '^[a-z0-9.-]+$', example: 'shop.example.com', required: true },
      { key: 'userName', kind: 'account_email', pattern: '^.+$', example: 'jana@example.com', required: true },
    ],
  })
  reset()
  const result = await callApiAppTool(definition, 'orders_list', {}, {
    accessToken: sealConnectionCredential({ storeDomain: 'shop.example.com', userName: 'ja:na@example.com' }, 'pw'),
    tenant: null, http,
  })
  assert.equal(result.success, false)
  assert.equal(seen.length, 0)
})

test('a QuickBooks company id stays one segment of the base path, and a tampered one sends nothing', async () => {
  for (const companyId of ['123/../456', '123?x=1', '..', '1%2F2', 'abc']) {
    reset()
    const result = await callFirstPartyTool({ provider: 'api', definition: 'quickbooks-online' }, 'company_get', {},
      { accessToken: sealConnectionCredential({ companyId }, 'qbo-token'), tenant: null, http })
    assert.deepEqual([result.success, seen.length], [false, 0], companyId)
  }
  reset(json(200, { QueryResponse: {} }))
  await callFirstPartyTool({ provider: 'api', definition: 'quickbooks-online' }, 'company_get', {},
    { accessToken: sealConnectionCredential({ companyId: '123' }, 'qbo-token'), tenant: null, http })
  assert.equal(seen[0]?.path, '/v3/company/123/query?query=select+*+from+CompanyInfo&minorversion=75')
})

test('an empty successful answer is a success with no data, and an empty failure stays a failure', async () => {
  reset((res) => { res.writeHead(200, { 'content-type': 'application/json' }).end() })
  const empty = await callFirstPartyTool({ provider: 'api', definition: 'vercel' }, 'user_get', {},
    { accessToken: 'vc-token', tenant: null, http })
  assert.deepEqual([empty.success, empty.output], [true, 'null'])
  reset((res) => { res.writeHead(200, { 'content-type': 'application/json' }).end('{not json') })
  assert.equal((await callFirstPartyTool({ provider: 'api', definition: 'vercel' }, 'user_get', {},
    { accessToken: 'vc-token', tenant: null, http })).success, false)
  reset((res) => { res.writeHead(500).end() })
  assert.equal((await callFirstPartyTool({ provider: 'api', definition: 'vercel' }, 'user_get', {},
    { accessToken: 'vc-token', tenant: null, http })).success, false)
})
