import assert from 'node:assert/strict'
import test from 'node:test'

import {
  callFirstPartyTool,
  ConnectionFieldsError,
  createInMemoryStateStore,
  sealConnectionCredential,
  type McpCatalogEntryRow,
} from '../src/index.js'
import { createStandIn, type Seen } from './api-app-stand-in.js'
import {
  actorContext, baseInstance, makePrismaStub, oauthCatalogEntry, publicResolver, startOAuth, USER_A,
} from './mcp-oauth-fixture.js'

/**
 * Twilio, WhatsApp Business and Google Ads through the one executor, against
 * a local stand-in server: the method, address, headers and body each vendor
 * would receive, following each vendor's documented requests. Nothing was
 * sent to a real Twilio, Meta or Google account. Then Google Ads' sign-in,
 * whose fixed authorization parameters nothing can drop or replace.
 */

const { seen, http, json, reset } = createStandIn()
const call = (definition: string, tool: string, args: unknown, accessToken: string) => callFirstPartyTool(
  { provider: 'api', definition }, tool, args, { accessToken, tenant: null, http })
const request = (): Seen => {
  assert.equal(seen.length, 1)
  return seen[0]!
}
const SID = 'AC0123456789abcdef0123456789abcdef'
const twilio = sealConnectionCredential({ accountSid: SID }, 'twilio-auth-token')

test('Twilio reads under the account\'s own address, signed with its Account SID and Auth Token', async () => {
  reset(json(200, { messages: [], next_page_uri: null }))
  assert.equal((await call('twilio', 'messages_list', { to: '+420601234567', page_size: 20 }, twilio)).success, true)
  assert.deepEqual([request().method, request().host, request().path], ['GET', 'api.twilio.com',
    `/2010-04-01/Accounts/${SID}/Messages.json?To=%2B420601234567&PageSize=20`])
  assert.equal(request().headers.authorization,
    `Basic ${Buffer.from(`${SID}:twilio-auth-token`).toString('base64')}`)
})

test('Twilio sends an SMS and places a call as form fields, never JSON', async () => {
  reset(json(201, { sid: 'SM1', status: 'queued' }))
  await call('twilio', 'message_send', { to: '+420601234567', from: '+442071838750', body: 'Balík je na cestě & brzy' },
    twilio)
  assert.deepEqual([request().method, request().path], ['POST', `/2010-04-01/Accounts/${SID}/Messages.json`])
  assert.equal(request().headers['content-type'], 'application/x-www-form-urlencoded')
  assert.deepEqual(Object.fromEntries(new URLSearchParams(request().body)),
    { To: '+420601234567', From: '+442071838750', Body: 'Balík je na cestě & brzy' })
  reset(json(201, { sid: 'CA1', status: 'queued' }))
  await call('twilio', 'call_create', { to: '+420601234567', from: '+442071838750',
    twiml_url: 'https://example.com/twiml/greeting.xml' }, twilio)
  assert.deepEqual(Object.fromEntries(new URLSearchParams(request().body)),
    { To: '+420601234567', From: '+442071838750', Url: 'https://example.com/twiml/greeting.xml' })
  reset()
  // A credential sealed without its Account SID, or with another kind of value, sends nothing.
  assert.equal((await call('twilio', 'messages_list', {}, 'twilio-auth-token')).success, false)
  assert.equal((await call('twilio', 'messages_list', {},
    sealConnectionCredential({ accountSid: 'AC12/../x' }, 'token'))).success, false)
  assert.equal(seen.length, 0)
})

const whatsapp = sealConnectionCredential({ phoneNumberId: '106540352242922', businessAccountId: '102290129340398' },
  'EAAJB-system-user')

test('WhatsApp reads its number and templates at the ids the person entered', async () => {
  reset(json(200, { id: '106540352242922', display_phone_number: '+420 601 234 567' }))
  await call('whatsapp-business', 'phone_number_get', {}, whatsapp)
  assert.deepEqual([request().method, request().host], ['GET', 'graph.facebook.com'])
  assert.match(request().path, /^\/v27\.0\/106540352242922\?fields=id%2Cdisplay_phone_number%2C/)
  assert.equal(request().headers.authorization, 'Bearer EAAJB-system-user')
  reset(json(200, { data: [], paging: {} }))
  await call('whatsapp-business', 'templates_list', { limit: 10 }, whatsapp)
  assert.match(request().path, /^\/v27\.0\/102290129340398\/message_templates\?limit=10&fields=/)
})

test('WhatsApp sends a template with its parameters, and a text inside the service window', async () => {
  reset(json(200, { messages: [{ id: 'wamid.1' }] }))
  await call('whatsapp-business', 'template_send', { to: '+420601234567', template_name: 'order_ready',
    language_code: 'cs', components: [{ type: 'body', parameters: [{ text: 'Jana' }, { text: '10:00' }] }] }, whatsapp)
  assert.deepEqual([request().method, request().path], ['POST', '/v27.0/106540352242922/messages'])
  assert.equal(request().headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(request().body), {
    to: '+420601234567',
    template: { name: 'order_ready', language: { code: 'cs' }, components: [
      { type: 'body', parameters: [{ text: 'Jana', type: 'text' }, { text: '10:00', type: 'text' }] },
    ] },
    messaging_product: 'whatsapp', recipient_type: 'individual', type: 'template',
  })
  reset(json(200, { messages: [{ id: 'wamid.2' }] }))
  await call('whatsapp-business', 'text_send', { to: '+420601234567', text: 'Dobrý den' }, whatsapp)
  assert.deepEqual(JSON.parse(request().body), { to: '+420601234567', text: { body: 'Dobrý den' },
    messaging_product: 'whatsapp', recipient_type: 'individual', type: 'text' })
  reset()
  // The sending number is the person's field: no argument names another.
  assert.equal((await call('whatsapp-business', 'text_send', { to: '+420601234567', text: 'x',
    phoneNumberId: '999999' }, whatsapp)).success, false)
  assert.equal(seen.length, 0)
})

test('Google Ads sends the manager account header only when the person entered one, and no developer token', async () => {
  reset(json(200, { resourceNames: ['customers/1234567890'] }))
  await call('google-ads', 'customers_list', {}, sealConnectionCredential({}, 'ya29.token'))
  assert.deepEqual([request().method, request().host, request().path],
    ['GET', 'googleads.googleapis.com', '/v26/customers:listAccessibleCustomers'])
  assert.equal(request().headers.authorization, 'Bearer ya29.token')
  assert.equal(request().headers['login-customer-id'], undefined)
  assert.equal(request().headers['developer-token'], undefined)
  reset(json(200, { results: [], fieldMask: 'campaign.name' }))
  const query = 'SELECT campaign.name, metrics.clicks FROM campaign WHERE segments.date DURING LAST_7_DAYS LIMIT 10'
  await call('google-ads', 'search', { customer_id: '1234567890', query },
    sealConnectionCredential({ loginCustomerId: '9876543210' }, 'ya29.token'))
  assert.deepEqual([request().method, request().path], ['POST', '/v26/customers/1234567890/googleAds:search'])
  assert.equal(request().headers['login-customer-id'], '9876543210')
  assert.deepEqual(JSON.parse(request().body), { query })
  reset()
  assert.equal((await call('google-ads', 'search', { customer_id: '123-456-7890', query }, sealConnectionCredential({},
    'ya29.token'))).success, false)
  assert.equal(seen.length, 0)
})

const adsEntry = (authorizationUrl: string): McpCatalogEntryRow => ({
  ...oauthCatalogEntry,
  id: 'catalog-google-ads', name: 'google-ads', label: 'Google Ads',
  authConfig: {
    method: 'oauth2', authorizationUrl, tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: ['https://www.googleapis.com/auth/adwords'], resourceIndicator: false,
    clientSource: 'operator_or_instance',
  },
  defaultTransportConfig: { transport: 'first_party', provider: 'api', definition: 'google-ads' },
})
const personal = { ...baseInstance, catalogEntryId: 'catalog-google-ads', scopeType: 'user' as const, scopeId: USER_A }
const operator = { operatorClients: [{ issuer: 'https://oauth2.googleapis.com', clientId: 'nessie-google' }] }

const startAds = async (authorizationUrl: string) => {
  const { prisma } = makePrismaStub({ instance: personal, catalogEntry: adsEntry(authorizationUrl) })
  const result = await startOAuth({ prisma, store: createInMemoryStateStore(), instanceId: personal.id, actorContext,
    callbackUrl: 'https://api.nessie.example/api/mcp/oauth/callback', resolveHost: publicResolver,
    clientResolution: operator })
  return new URL(result.authorizationUrl)
}

test('Google Ads asks for offline access and consent on every sign-in', async () => {
  const url = await startAds('https://accounts.google.com/o/oauth2/v2/auth')
  assert.equal(`${url.origin}${url.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth')
  assert.equal(url.searchParams.get('access_type'), 'offline')
  assert.equal(url.searchParams.get('prompt'), 'consent')
  assert.equal(url.searchParams.get('client_id'), 'nessie-google')
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/adwords')
})

test('a stored address that carries a query is refused before any sign-in starts', async () => {
  // The filled sign-in address of an app with connection fields may carry no query, so a stored row cannot
  // smuggle in access_type=online, prompt=none or a client of its own; nothing reaches Google.
  const { prisma } = makePrismaStub({ instance: personal,
    catalogEntry: adsEntry('https://accounts.google.com/o/oauth2/v2/auth?access_type=online&prompt=none&client_id=x') })
  const store = createInMemoryStateStore()
  await assert.rejects(startOAuth({ prisma, store, instanceId: personal.id, actorContext,
    callbackUrl: 'https://api.nessie.example/api/mcp/oauth/callback', resolveHost: publicResolver,
    clientResolution: operator }), (error: unknown) => error instanceof ConnectionFieldsError)
})

test('an app whose definition fixes nothing gets no extra parameters', async () => {
  const zendesk: McpCatalogEntryRow = { ...adsEntry('https://{subdomain}.zendesk.com/oauth/authorizations/new'),
    authConfig: { method: 'oauth2', authorizationUrl: 'https://{subdomain}.zendesk.com/oauth/authorizations/new',
      tokenUrl: 'https://{subdomain}.zendesk.com/oauth/tokens', scopes: ['read'], resourceIndicator: false,
      clientSource: 'operator_or_instance' },
    defaultTransportConfig: { transport: 'first_party', provider: 'api', definition: 'zendesk' } }
  const { prisma } = makePrismaStub({ instance: personal, catalogEntry: zendesk })
  const result = await startOAuth({ prisma, store: createInMemoryStateStore(), instanceId: personal.id, actorContext,
    callbackUrl: 'https://api.nessie.example/api/mcp/oauth/callback', resolveHost: publicResolver,
    clientResolution: { operatorClients: [{ issuer: 'https://{subdomain}.zendesk.com', clientId: 'z' }] },
    connectionFields: { subdomain: 'acme' } })
  const url = new URL(result.authorizationUrl)
  assert.equal(url.searchParams.get('access_type'), null)
  assert.equal(url.searchParams.get('prompt'), null)
})
