import assert from 'node:assert/strict'
import test from 'node:test'

import { callFirstPartyTool, sealConnectionCredential } from '../src/index.js'
import { createStandIn, type Seen } from './api-app-stand-in.js'
import { apiAppSource } from './api-app-fixtures.js'

/**
 * One read and one write (or draft) of each third-tranche API app through the
 * one executor, against a local stand-in server: the method, address, headers
 * and body each vendor would receive. The shapes follow each vendor's
 * documented requests; none was sent to a real account.
 */

const { seen, http, json, reset } = createStandIn()
const call = (definition: string, tool: string, args: unknown, accessToken: string) => callFirstPartyTool(
  apiAppSource(definition), tool, args, { accessToken, tenant: null, http })
const request = (): Seen => {
  assert.equal(seen.length, 1)
  return seen[0]!
}
const body = () => JSON.parse(request().body) as unknown
const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`

test('WordPress.com lists posts, and a new post is always a draft', async () => {
  reset(json(200, { found: 0, posts: [] }))
  assert.equal((await call('wordpress', 'posts_list', { site: 'example.wordpress.com', status: 'draft,publish',
    number: 5 }, 'wp-token')).success, true)
  assert.deepEqual([request().method, request().host, request().path], ['GET', 'public-api.wordpress.com',
    '/rest/v1.1/sites/example.wordpress.com/posts?status=draft%2Cpublish&number=5'])
  assert.equal(request().headers.authorization, 'Bearer wp-token')
  reset(json(200, { ID: 7, status: 'draft' }))
  await call('wordpress', 'post_draft_create', { site: '123456', title: 'Novinky', content: '<p>Ahoj</p>' }, 'wp-token')
  assert.deepEqual([request().method, request().path], ['POST', '/rest/v1.1/sites/123456/posts/new'])
  assert.deepEqual(body(), { title: 'Novinky', content: '<p>Ahoj</p>', status: 'draft' })
  reset()
  assert.equal((await call('wordpress', 'post_draft_create', { site: '1', title: 't', content: 'c',
    status: 'publish' }, 'wp-token')).success, false)
  assert.equal(seen.length, 0)
})

test('WooCommerce signs in with the field\'s user name and the application password without its spaces', async () => {
  const sealed = sealConnectionCredential({ storeDomain: 'shop.example.com', userName: 'Shop Admin' },
    'abcd EFGH 1234 ijkl MNOP 5678')
  reset(json(200, []))
  await call('woocommerce', 'orders_list', { status: 'processing,on-hold', per_page: 20 }, sealed)
  assert.deepEqual([request().method, request().host, request().path],
    ['GET', 'shop.example.com', '/wp-json/wc/v3/orders?status=processing%2Con-hold&per_page=20'])
  assert.equal(request().headers.authorization, basic('Shop Admin', 'abcdEFGH1234ijklMNOP5678'))
  reset(json(201, { id: 9 }))
  await call('woocommerce', 'order_note_add', { order_id: 723, note: 'Balík odešel dnes.', customer_note: true }, sealed)
  assert.deepEqual([request().method, request().path], ['POST', '/wp-json/wc/v3/orders/723/notes'])
  assert.deepEqual(body(), { note: 'Balík odešel dnes.', customer_note: true })
})

test('Shopify sends only its fixed GraphQL documents, with the caller\'s values as variables', async () => {
  const sealed = sealConnectionCredential({ store: 'acme-shop' }, 'shpua_token')
  reset(json(200, { data: { orders: { nodes: [] } } }))
  await call('shopify', 'orders_list', { first: 5, query: 'financial_status:paid' }, sealed)
  assert.deepEqual([request().method, request().host, request().path],
    ['POST', 'acme-shop.myshopify.com', '/admin/api/2026-10/graphql.json'])
  assert.equal(request().headers.authorization, 'Bearer shpua_token')
  const sent = body() as { query: string; variables: unknown }
  assert.match(sent.query, /^query\(\$first: Int = 20, \$after: String, \$query: String\) \{\n {2}orders\(/)
  assert.deepEqual(sent.variables, { first: 5, query: 'financial_status:paid' })
  reset(json(200, { data: { orderUpdate: { order: { id: 'gid://shopify/Order/1' }, userErrors: [] } } }))
  await call('shopify', 'order_note_update', { id: 'gid://shopify/Order/1', note: 'Zabalit jako dárek' }, sealed)
  const update = body() as { query: string; variables: unknown }
  assert.match(update.query, /^mutation\(\$input: OrderInput!\) \{\n {2}orderUpdate\(input: \$input\)/)
  assert.deepEqual(update.variables, { input: { id: 'gid://shopify/Order/1', note: 'Zabalit jako dárek' } })
  reset()
  for (const args of [{ query: 'x', first: 1, mutation: 'x' }, { first: 1, variables: { id: 'x' } }]) {
    assert.equal((await call('shopify', 'orders_list', args, sealed)).success, false)
  }
  assert.equal(seen.length, 0)
})

test('Square searches orders with its fixed sort, and drafts an invoice with one balance request', async () => {
  reset(json(200, { orders: [] }))
  await call('square', 'orders_search', { location_ids: ['L1'], states: ['OPEN'],
    created_after: '2026-11-01T00:00:00Z' }, 'sq-token')
  assert.deepEqual([request().method, request().host, request().path], ['POST', 'connect.squareup.com',
    '/v2/orders/search'])
  assert.equal(request().headers['square-version'], '2026-09-16')
  assert.equal(request().headers.authorization, 'Bearer sq-token')
  assert.deepEqual(body(), { location_ids: ['L1'], query: {
    filter: { state_filter: { states: ['OPEN'] }, date_time_filter: { created_at: { start_at: '2026-11-01T00:00:00Z' } } },
    sort: { sort_field: 'CREATED_AT', sort_order: 'DESC' },
  } })
  reset(json(200, { invoice: { id: 'inv:0', status: 'DRAFT' } }))
  await call('square', 'invoice_draft_create', { idempotency_key: 'k-1', location_id: 'L1', order_id: 'O1',
    customer_id: 'C1', payment_requests: [{ due_date: '2026-12-31' }], delivery_method: 'EMAIL', accept_card: true },
  'sq-token')
  assert.deepEqual([request().method, request().path], ['POST', '/v2/invoices'])
  assert.deepEqual(body(), { idempotency_key: 'k-1', invoice: {
    location_id: 'L1', order_id: 'O1', primary_recipient: { customer_id: 'C1' },
    payment_requests: [{ due_date: '2026-12-31', request_type: 'BALANCE' }], delivery_method: 'EMAIL',
    accepted_payment_methods: { card: true },
  } })
})

test('QuickBooks names the connection\'s company in the address and pins minor version 75', async () => {
  const sealed = sealConnectionCredential({ companyId: '9130355377388236' }, 'qbo-token')
  reset(json(200, { QueryResponse: {} }))
  await call('quickbooks-online', 'query', { query: "select * from Invoice where Balance > '0'" }, sealed)
  assert.deepEqual([request().method, request().host], ['GET', 'quickbooks.api.intuit.com'])
  assert.equal(request().path, '/v3/company/9130355377388236/query?query=select+*+from+Invoice+where+Balance+%3E+%270%27'
    + '&minorversion=75')
  assert.equal(request().headers.accept, 'application/json')
  reset(json(200, { Invoice: { Id: '130' } }))
  await call('quickbooks-online', 'invoice_create', { customer_id: '58', lines: [
    { item_id: '1', amount: 150.5, quantity: 2, unit_price: 75.25, description: 'Konzultace' },
  ], due_date: '2026-12-31' }, sealed)
  assert.deepEqual([request().method, request().path], ['POST', '/v3/company/9130355377388236/invoice?minorversion=75'])
  assert.deepEqual(body(), { CustomerRef: { value: '58' }, DueDate: '2026-12-31', Line: [{
    SalesItemLineDetail: { ItemRef: { value: '1' }, Qty: 2, UnitPrice: 75.25 }, Amount: 150.5,
    Description: 'Konzultace', DetailType: 'SalesItemLineDetail',
  }] })
})

test('Mailchimp reads one root with the key as a bearer, and adds a contact as pending', async () => {
  reset(json(200, { lists: [] }))
  await call('mailchimp', 'lists_list', { count: 1 }, '0123456789abcdef0123456789abcdef-us6')
  assert.deepEqual([request().method, request().host, request().path], ['GET', 'api.mailchimp.com', '/3.0/lists?count=1'])
  assert.equal(request().headers.authorization, 'Bearer 0123456789abcdef0123456789abcdef-us6')
  reset(json(200, { id: 'abc', status: 'pending' }))
  await call('mailchimp', 'member_add', { list_id: 'a1b2c3', email_address: 'jana@example.com', status: 'pending',
    first_name: 'Jana' }, '0123456789abcdef0123456789abcdef-us6')
  assert.deepEqual([request().method, request().path], ['POST', '/3.0/lists/a1b2c3/members'])
  assert.deepEqual(body(), { email_address: 'jana@example.com', status: 'pending', merge_fields: { FNAME: 'Jana' } })
})

test('Vercel names the team as teamId, never follows the build log, and redeploys by id', async () => {
  reset(json(200, []))
  await call('vercel', 'deployment_events_list', { deployment: 'dpl_abc', team_id: 'team_1', limit: 100 }, 'vc-token')
  assert.deepEqual([request().method, request().host, request().path], ['GET', 'api.vercel.com',
    '/v3/deployments/dpl_abc/events?teamId=team_1&limit=100&follow=0'])
  reset(json(200, { id: 'dpl_new' }))
  await call('vercel', 'deployment_redeploy', { team_id: 'team_1', name: 'web', deployment_id: 'dpl_abc',
    target: 'production' }, 'vc-token')
  assert.deepEqual([request().method, request().path], ['POST', '/v13/deployments?teamId=team_1'])
  assert.deepEqual(body(), { name: 'web', deploymentId: 'dpl_abc', target: 'production' })
  reset()
  assert.equal((await call('vercel', 'deployment_events_list', { deployment: 'dpl_abc', follow: 1 }, 'vc-token')).success,
    false)
  assert.equal(seen.length, 0)
})

test('BambooHR reads with the key as the Basic user name at the company\'s own subdomain', async () => {
  const sealed = sealConnectionCredential({ companyDomain: 'acme' }, 'bamboo-key')
  reset(json(200, { requests: [] }))
  await call('bamboohr', 'time_off_requests_list', { start: '2026-12-01', end: '2026-12-31', employee_id: '42' },
    sealed)
  assert.deepEqual([request().method, request().host, request().path], ['GET', 'acme.bamboohr.com',
    '/api/v1/time_off/requests?start=2026-12-01&end=2026-12-31&employeeId=42'])
  assert.equal(request().headers.authorization, basic('bamboo-key', 'x'))
  assert.equal(request().headers.accept, 'application/json')
})

test('LinkedIn sends its version headers, and a post\'s empty 201 answer is a success', async () => {
  reset(json(200, { elements: [] }))
  await call('linkedin', 'posts_list', { author: 'urn:li:organization:2414183', count: 10 }, 'li-token')
  assert.deepEqual([request().method, request().host, request().path], ['GET', 'api.linkedin.com',
    '/rest/posts?author=urn%3Ali%3Aorganization%3A2414183&count=10&q=author&sortBy=LAST_MODIFIED'])
  assert.equal(request().headers['linkedin-version'], '202611')
  assert.equal(request().headers['x-restli-protocol-version'], '2.0.0')
  reset((res) => { res.writeHead(201, { 'x-restli-id': 'urn:li:share:1' }).end() })
  const posted = await call('linkedin', 'post_create', { author: 'urn:li:person:5abc_dEfgH', commentary: 'Nové místo!',
    visibility: 'PUBLIC' }, 'li-token')
  assert.deepEqual([posted.success, posted.output], [true, 'null'])
  assert.deepEqual([request().method, request().path], ['POST', '/rest/posts'])
  assert.deepEqual(body(), { author: 'urn:li:person:5abc_dEfgH', commentary: 'Nové místo!', visibility: 'PUBLIC',
    lifecycleState: 'PUBLISHED', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [],
      thirdPartyDistributionChannels: [] }, isReshareDisabledByAuthor: false })
})
