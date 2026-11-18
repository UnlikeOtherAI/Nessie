import assert from 'node:assert/strict'
import test from 'node:test'

import { operationInputSchema } from '@nessie/api-apps'

import { apiDefinition } from './definitions.js'

/**
 * The nine definitions of the third tranche: each parses (the manifest loader
 * parses every file), signs in as its vendor documents, checks
 * its connection with a read, and declares exactly the effects reviewed here.
 * The approval rule itself reads the stored effect; see the worker's
 * api-app-write-approval test.
 */

const definition = apiDefinition
const effects = (slug: string) => Object.fromEntries(definition(slug).operations
  .map((operation) => [operation.name, operation.effect]))

const EXPECTED: Record<string, Record<string, 'read' | 'draft' | 'write'>> = {
  wordpress: { me_get: 'read', sites_list: 'read', posts_list: 'read', post_get: 'read', post_draft_create: 'draft',
    post_publish: 'write' },
  woocommerce: { orders_list: 'read', order_get: 'read', order_notes_list: 'read', products_list: 'read',
    customers_list: 'read', order_note_add: 'write' },
  shopify: { shop_get: 'read', orders_list: 'read', order_get: 'read', products_list: 'read', customers_list: 'read',
    order_note_update: 'write' },
  square: { locations_list: 'read', payments_list: 'read', orders_search: 'read', customers_list: 'read',
    customer_get: 'read', invoices_list: 'read', invoice_get: 'read', order_create: 'write',
    invoice_draft_create: 'draft' },
  'quickbooks-online': { company_get: 'read', query: 'read', report_get: 'read', invoice_create: 'write' },
  mailchimp: { lists_list: 'read', members_list: 'read', members_search: 'read', campaigns_list: 'read',
    campaign_report_get: 'read', member_add: 'write' },
  vercel: { user_get: 'read', teams_list: 'read', projects_list: 'read', project_get: 'read', deployments_list: 'read',
    deployment_get: 'read', deployment_events_list: 'read', deployment_redeploy: 'write' },
  bamboohr: { company_get: 'read', directory_get: 'read', employee_get: 'read', time_off_requests_list: 'read',
    whos_out_list: 'read' },
  linkedin: { me_get: 'read', organizations_list: 'read', posts_list: 'read', post_create: 'write' },
}

test('each new definition declares exactly the reviewed operations and effects, and checks with a read', () => {
  for (const [slug, expected] of Object.entries(EXPECTED)) {
    assert.deepEqual(effects(slug), expected, slug)
    const app = definition(slug)
    assert.equal(app.operations.find((operation) => operation.name === app.check.operation)?.effect, 'read', slug)
  }
})

test('each new definition signs in as its vendor documents', () => {
  const oauth = (slug: string) => {
    const { auth } = definition(slug)
    assert.equal(auth.method, 'oauth2', slug)
    return auth.method === 'oauth2' ? auth : null
  }
  assert.equal(oauth('wordpress')?.tokenUrl, 'https://public-api.wordpress.com/oauth2/token')
  assert.equal(oauth('shopify')?.authorizationUrl, 'https://{store}.myshopify.com/admin/oauth/authorize')
  assert.deepEqual(oauth('shopify')?.scopes, ['read_orders,write_orders,read_products,read_customers'])
  assert.equal(oauth('quickbooks-online')?.tokenUrl, 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer')
  assert.deepEqual(oauth('quickbooks-online')?.scopes, ['com.intuit.quickbooks.accounting'])
  assert.equal(oauth('linkedin')?.authorizationUrl, 'https://www.linkedin.com/oauth/v2/authorization')
  assert.deepEqual(definition('woocommerce').auth, { method: 'basic', username: { from: 'field', key: 'userName' },
    password: { from: 'credential', removeSpaces: true } })
  assert.deepEqual(definition('bamboohr').auth,
    { method: 'basic', username: { from: 'credential' }, password: { from: 'fixed', value: 'x' } })
  for (const slug of ['square', 'mailchimp', 'vercel']) assert.deepEqual(definition(slug).auth, { method: 'bearer' }, slug)
})

test('each customer-specific address is built only from declared fields', () => {
  const fields = (slug: string) => definition(slug).connectionFields.map((field) => [field.key, field.kind])
  assert.deepEqual(fields('woocommerce'), [['storeDomain', 'store_domain'], ['userName', 'username']])
  assert.equal(definition('woocommerce').baseUrl, 'https://{storeDomain}/wp-json/wc/v3')
  assert.deepEqual(fields('shopify'), [['store', 'subdomain']])
  assert.deepEqual(fields('quickbooks-online'), [['companyId', 'company_id']])
  assert.equal(definition('quickbooks-online').baseUrl, 'https://quickbooks.api.intuit.com/v3/company/{companyId}')
  assert.deepEqual(fields('bamboohr'), [['companyDomain', 'subdomain']])
  for (const slug of ['wordpress', 'square', 'mailchimp', 'vercel', 'linkedin']) assert.deepEqual(fields(slug), [], slug)
})

test('the values a vendor needs on every call are fixed by the definition, never by a caller', () => {
  const fixed = (slug: string, name: string) => definition(slug).operations.find((operation) => operation.name === name)
    ?.fixed
  assert.deepEqual(fixed('wordpress', 'post_draft_create')?.body, { status: 'draft' })
  assert.deepEqual(fixed('wordpress', 'post_publish')?.body, { status: 'publish' })
  assert.match(String(fixed('shopify', 'orders_list')?.body.query), /^query\(/)
  assert.match(String(fixed('shopify', 'order_note_update')?.body.query), /^mutation\(\$input: OrderInput!\)/)
  for (const name of ['shop_get', 'orders_list', 'order_get', 'products_list', 'customers_list']) {
    assert.doesNotMatch(String(fixed('shopify', name)?.body.query), /mutation/, name)
  }
  assert.deepEqual(fixed('quickbooks-online', 'query')?.query, { minorversion: 75 })
  assert.deepEqual(fixed('vercel', 'deployment_events_list')?.query, { follow: 0 })
  assert.equal(fixed('linkedin', 'post_create')?.body.lifecycleState, 'PUBLISHED')
  assert.deepEqual(definition('linkedin').headers, { 'Linkedin-Version': '202611', 'X-Restli-Protocol-Version': '2.0.0' })
  assert.deepEqual(definition('square').headers, { 'Square-Version': '2026-09-16' })
})

test('the catalogue ids are fixed and distinct', () => {
  const ids = Object.keys(EXPECTED).map((slug) => definition(slug).catalogId)
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(ids.map((id) => id.slice(-2)), ['0c', '0d', '0e', '0f', '10', '11', '12', '13', '14'])
})

test('the three new definitions parse with the documented sign-in and the right effects', () => {
  assert.deepEqual(apiDefinition('freshdesk').auth,
    { method: 'basic', username: { from: 'credential' }, password: { from: 'fixed', value: 'X' } })
  assert.equal(apiDefinition('zendesk').auth.method, 'oauth2')
  assert.deepEqual(apiDefinition('telegram').auth, { method: 'path_token', segmentPrefix: 'bot' })
  assert.deepEqual(effects('freshdesk'), { agent_me: 'read', tickets_list: 'read', ticket_get: 'read',
    ticket_conversations_list: 'read', contacts_list: 'read', contact_get: 'read', ticket_reply: 'write',
    ticket_note_add: 'write' })
  assert.deepEqual(effects('zendesk'), { user_me: 'read', tickets_list: 'read', ticket_get: 'read',
    ticket_comments_list: 'read', users_list: 'read', user_get: 'read', search: 'read', ticket_comment_add: 'write' })
  assert.deepEqual(effects('telegram'), { bot_get: 'read', updates_list: 'read', chat_get: 'read', message_send: 'write' })
  for (const slug of ['freshdesk', 'zendesk', 'telegram']) {
    const found = apiDefinition(slug)
    assert.equal(found.operations.find((operation) => operation.name === found.check.operation)?.effect, 'read')
  }
})

test('Discord\'s message always turns every mention type off', () => {
  const send = apiDefinition('discord').operations.find((operation) => operation.name === 'message_send')
  assert.deepEqual(send?.fixed, { query: {}, body: { 'allowed_mentions.parse': [] } })
  assert.equal(operationInputSchema(send!).safeParse({ channel_id: '1', content: 'x', allowed_mentions: {} }).success,
    false)
})
