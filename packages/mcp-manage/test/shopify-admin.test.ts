import assert from 'node:assert/strict'
import test from 'node:test'
import { sealConnectionCredential } from '../src/connection-fields.js'
import { callFirstPartyTool, firstPartyToolClass, firstPartyToolDescriptors } from '../src/first-party-providers.js'
import { createStandIn } from './api-app-stand-in.js'

const { http, seen, reset, json } = createStandIn()
const source = { provider: 'shopify-admin' } as const
const secret = sealConnectionCredential({ store: 'test-store' }, 'shop-test-token')
const call = (tool: string, args: unknown, accessToken = secret) =>
  callFirstPartyTool(source, tool, args, { tenant: null, accessToken, http })

test('Shopify Admin exposes reads and one approval-gated mutation', () => {
  assert.deepEqual(Object.fromEntries(firstPartyToolDescriptors(source).map(tool =>
    [tool.name, firstPartyToolClass(source, tool).effect])), {
    store_access: 'read', admin_query: 'read', admin_mutation: 'write',
  })
})

test('queries and mutations use the sealed shop, token header and nested variables', async () => {
  for (const [tool, document, variables, data] of [
    ['admin_query', 'query { ...Store } fragment Store on QueryRoot { shop { name } }', {}, { shop: { name: 'Store' } }],
    ['admin_mutation', 'mutation Update($p: ProductUpdateInput!) { productUpdate(product: $p) { product { id } userErrors { message } } }',
      { p: { id: 'gid://shopify/Product/5', tags: ['spring'] } }, { productUpdate: { product: { id: 'gid://shopify/Product/5' }, userErrors: [] } }],
  ] as const) {
    reset(json(200, { data }))
    const result = await call(tool, { document, variables })
    assert.equal(result.success, true)
    assert.deepEqual(JSON.parse(result.output), { data })
    assert.equal(seen.length, 1)
    assert.equal(seen[0]?.method, 'POST')
    assert.equal(seen[0]?.host, 'test-store.myshopify.com')
    assert.equal(seen[0]?.path, '/admin/api/2026-10/graphql.json')
    assert.equal(seen[0]?.headers['x-shopify-access-token'], 'shop-test-token')
    assert.deepEqual(JSON.parse(seen[0]!.body), { query: document, variables })
  }
})

test('wrong operation types, mixed documents and malformed destinations send nothing', async () => {
  reset()
  const query = '{ shop { name } }'
  const mutation = 'mutation M { productDelete(input: {id: "unused"}) { deletedProductId } }'
  for (const args of [{ document: mutation }, { document: query + mutation }, { document: 'subscription { x }' },
    { document: 'not GraphQL' }, { document: query, store: 'another-shop' }]) {
    assert.equal((await call('admin_query', args)).success, false)
  }
  assert.equal((await call('admin_mutation', { document: query })).success, false)
  assert.equal((await call('store_access', {}, sealConnectionCredential({ store: 'test.invalid' }, 'unused'))).success, false)
  assert.equal(seen.length, 0)
})

test('Shopify errors in HTTP 200 responses retain partial results and report failure', async () => {
  const document = 'mutation { productUpdate(product:{title:"Blue"}) { userErrors { message } } }'
  for (const response of [{ data: null, errors: [{ message: 'Access denied' }] },
    { data: { productUpdate: { userErrors: [{ message: 'Invalid product' }] } } }]) {
    reset(json(200, response))
    const result = await call('admin_mutation', { document })
    assert.equal(result.success, false)
    assert.deepEqual(JSON.parse(result.output), response)
    assert.equal(seen.length, 1)
  }
})

test('aliased mutation errors in a fragment are reported under the matching payload', async () => {
  const document = 'mutation { rename: productUpdate(product:{title:"Blue"}) { ...Outcome } } '
    + 'fragment Outcome on ProductUpdatePayload { problems: userErrors { message } }'
  reset(json(200, { data: { rename: { problems: [{ message: 'Missing product ID' }] } } }))
  assert.equal((await call('admin_mutation', { document })).success, false)
})
