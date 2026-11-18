import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ApiAppDefinitionSchema,
  findApiAppDefinition,
  OAUTH_FLOW_PARAMETERS,
  operationInputSchema,
  operationJsonSchema,
  type ApiAppDefinitionInput,
} from '../src/index.js'

/**
 * Twilio, WhatsApp Business and Google Ads, and the engine rules they need:
 * fixed authorization parameters an OAuth app's sign-in always carries, form
 * bodies, connection fields in an operation's path and in a header, and one
 * more level of listed objects. Each rule's refusals are checked here.
 */

type Mutable = ApiAppDefinitionInput & Record<string, unknown>
const definition = (slug: string) => {
  const found = findApiAppDefinition(slug)
  assert.ok(found, slug)
  return found
}
const operationOf = (slug: string, name: string) => {
  const found = definition(slug).operations.find((operation) => operation.name === name)
  assert.ok(found, `${slug} ${name}`)
  return found
}
/** A shipped definition as plain data, to change one thing and parse it again. */
const copy = (slug: string): Mutable => JSON.parse(JSON.stringify(definition(slug))) as Mutable
const parses = (value: Mutable) => ApiAppDefinitionSchema.safeParse(value).success
type Tree = Record<string, unknown>
/** The object at a path inside plain data, to change one value in place. */
const at = (root: unknown, ...path: Array<string | number>): Tree =>
  path.reduce<unknown>((node, key) => (node as Tree)[String(key)], root) as Tree
const named = (value: Mutable, name: string): Tree =>
  (value.operations as Tree[]).find((operation) => operation.name === name)!

test('Google Ads fixes offline access on its sign-in, and no fixed parameter may be one the flow sets', () => {
  const auth = definition('google-ads').auth
  assert.equal(auth.method, 'oauth2')
  assert.deepEqual(auth.method === 'oauth2' ? auth.authorizationParams : null,
    { access_type: 'offline', prompt: 'consent' })
  for (const name of OAUTH_FLOW_PARAMETERS) {
    const changed = copy('google-ads')
    ;(changed.auth as Record<string, unknown>).authorizationParams = { access_type: 'offline', [name]: 'x' }
    assert.equal(parses(changed), false, name)
  }
  for (const params of [{ 'Access-Type': 'offline' }, { prompt: 'con sent' }, { prompt: '' }]) {
    const changed = copy('google-ads')
    ;(changed.auth as Record<string, unknown>).authorizationParams = params
    assert.equal(parses(changed), false, JSON.stringify(params))
  }
  const bearer = copy('twilio')
  bearer.auth = { method: 'bearer', authorizationParams: { prompt: 'consent' } } as never
  assert.equal(parses(bearer), false, 'only an OAuth app has authorization parameters')
  // Every other OAuth app sends none.
  for (const slug of ['zendesk', 'shopify', 'wordpress', 'quickbooks-online', 'linkedin']) {
    const other = definition(slug).auth
    assert.deepEqual(other.method === 'oauth2' ? other.authorizationParams : null, {}, slug)
  }
})

test('Google Ads only reads, names its manager account in a header, and sends no developer token', () => {
  const ads = definition('google-ads')
  assert.deepEqual(ads.operations.map((operation) => [operation.name, operation.effect]),
    [['customers_list', 'read'], ['search', 'read']])
  assert.deepEqual(ads.fieldHeaders, { 'login-customer-id': 'loginCustomerId' })
  assert.deepEqual(ads.headers, {})
  assert.equal(ads.connectionFields[0]?.required, false)
  for (const header of ['Authorization', 'host']) {
    const changed = copy('google-ads')
    changed.fieldHeaders = { [header]: 'loginCustomerId' }
    assert.equal(parses(changed), false, header)
  }
  const clash = copy('google-ads')
  clash.headers = { 'login-customer-id': '1' }
  assert.equal(parses(clash), false, 'a field header cannot replace a fixed header')
  const undeclared = copy('google-ads')
  undeclared.fieldHeaders = { 'login-customer-id': 'managerId' }
  assert.equal(parses(undeclared), false)
  const wrongKind = copy('zendesk')
  wrongKind.fieldHeaders = { 'X-Subdomain': 'subdomain' }
  assert.equal(parses(wrongKind), false, 'only a header kind may be sent as a header')
})

test('Twilio sends its writes as form fields and signs in with the Account SID field', () => {
  const twilio = definition('twilio')
  assert.deepEqual(twilio.auth, { method: 'basic', username: { from: 'field', key: 'accountSid' },
    password: { from: 'credential' } })
  assert.deepEqual(twilio.operations.map((operation) => [operation.name, operation.effect, operation.bodyFormat]), [
    ['messages_list', 'read', 'json'], ['calls_list', 'read', 'json'], ['phone_numbers_list', 'read', 'json'],
    ['message_send', 'write', 'form'], ['call_create', 'write', 'form'],
  ])
  const companyKind = copy('twilio')
  ;(companyKind.connectionFields as Array<Record<string, unknown>>)[0]!.kind = 'company_id'
  assert.equal(parses(companyKind), false, 'a company id is not a sign-in name')
})

test('a form body holds only top-level scalars', () => {
  const nested = copy('twilio')
  at(named(nested, 'message_send'), 'input', 'body').path = 'Message.Body'
  assert.equal(parses(nested), false)
  const list = copy('twilio')
  at(named(list, 'call_create'), 'input').media = { type: 'array', in: 'body', required: false, maxItems: 2, description: 'Media.',
    items: { type: 'string', maxLength: 10 } }
  assert.equal(parses(list), false)
  const fixedList = copy('twilio')
  named(fixedList, 'message_send').fixed = { body: { StatusCallbackEvent: ['initiated'] } }
  assert.equal(parses(fixedList), false)
})

test('WhatsApp names its number and account from connection fields, never from a caller', () => {
  const whatsapp = definition('whatsapp-business')
  assert.deepEqual(whatsapp.operations.map((operation) => [operation.name, operation.effect, operation.path]), [
    ['phone_number_get', 'read', '/{phoneNumberId}'],
    ['templates_list', 'read', '/{businessAccountId}/message_templates'],
    ['template_send', 'write', '/{phoneNumberId}/messages'],
    ['text_send', 'write', '/{phoneNumberId}/messages'],
  ])
  for (const operation of whatsapp.operations) {
    const advertised = Object.keys(operationJsonSchema(operation).properties as object)
    assert.equal(advertised.some((key) => /phone_number_id|business_account_id|phoneNumberId/.test(key)), false)
  }
  const mutate = (change: (operations: Tree[], value: Mutable) => void) => {
    const value = copy('whatsapp-business')
    change(value.operations as Tree[], value)
    return parses(value)
  }
  assert.equal(mutate((operations) => { operations[0]!.path = '/{wabaId}' }), false, 'an undeclared field')
  assert.equal(mutate((_operations, value) => {
    ;(value.connectionFields as Array<Record<string, unknown>>)[0]!.required = false
  }), false, 'an optional field in a path')
  assert.equal(mutate((operations) => {
    operations[0]!.input = { phoneNumberId: { type: 'string', in: 'path', required: true, maxLength: 20,
      description: 'Id.' } }
  }), false, 'a placeholder that names both an input and a field')
  const zendesk = copy('zendesk')
  at(zendesk.operations, 0).path = '/{subdomain}/users/me'
  assert.equal(parses(zendesk), false, 'a subdomain does not fill a path segment')
})

test('a template\'s parameters are a list inside a list, strict at each level, and stop there', () => {
  const send = operationOf('whatsapp-business', 'template_send')
  const schema = operationInputSchema(send)
  const valid = { to: '+420601234567', template_name: 'order_ready', language_code: 'cs',
    components: [{ type: 'body', parameters: [{ text: 'Jana' }, { text: '10:00', parameter_name: 'time' }] }] }
  assert.equal(schema.safeParse(valid).success, true)
  for (const invalid of [
    { ...valid, components: [{ type: 'button', parameters: [{ text: 'x' }] }] },
    { ...valid, components: [{ type: 'body', parameters: [{ text: 'x', type: 'image' }] }] },
    { ...valid, components: [{ type: 'body', parameters: [] }] },
    { ...valid, messaging_product: 'sms' },
    { ...valid, to: '420601234567' },
  ]) assert.equal(schema.safeParse(invalid).success, false, JSON.stringify(invalid))
  const inner = at(operationJsonSchema(send).properties, 'components', 'items', 'properties', 'parameters', 'items')
  assert.equal(inner.additionalProperties, false)
  assert.deepEqual(Object.keys(inner.properties as Tree), ['text', 'parameter_name'])
  const deeper = copy('whatsapp-business')
  at(named(deeper, 'template_send'), 'input', 'components', 'items', 'properties', 'parameters', 'items',
    'properties').extra = { type: 'array', required: false, maxItems: 1, description: 'Too deep.',
    items: { type: 'string', maxLength: 5 } }
  assert.equal(parses(deeper), false, 'nesting stops two levels down')
})
