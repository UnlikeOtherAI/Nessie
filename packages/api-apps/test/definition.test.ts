import assert from 'node:assert/strict'
import test from 'node:test'

import {
  API_APP_DEFINITIONS,
  ApiAppDefinitionSchema,
  findApiAppDefinition,
  operationInputSchema,
  operationJsonSchema,
  type ApiAppDefinitionInput,
} from '../src/index.js'

/** The definition contract: closed, every input bound to where it goes, the address fixed by the definition. */

const valid = (): ApiAppDefinitionInput => ({
  slug: 'example', catalogId: '6b0e1d2c-3f4a-4b5c-8d6e-7f8091a2b3c4', name: 'Example', vendor: 'Example Inc',
  website: 'https://example.com', documentation: 'https://example.com/docs', categories: ['productivity'],
  listing: { shortDescription: 'Read examples.', longDescription: 'Read examples.', tags: [], aliases: [] },
  auth: { method: 'bearer' }, baseUrl: 'https://api.example.com/v1',
  operations: [{
    name: 'item_get', title: 'Read an item', description: 'Read one item.', effect: 'read', method: 'GET',
    path: '/items/{item_id}',
    input: {
      item_id: { type: 'string', in: 'path', required: true, maxLength: 20, pattern: '^[0-9]+$', description: 'Item id.' },
      fields: { type: 'string', in: 'query', required: false, maxLength: 100, description: 'Fields to return.' },
    },
  }],
  check: { operation: 'item_get', arguments: { item_id: '1' } },
})
const fails = (mutate: (definition: ApiAppDefinitionInput & Record<string, unknown>) => void): void => {
  const definition = valid() as ApiAppDefinitionInput & Record<string, unknown>
  mutate(definition)
  assert.equal(ApiAppDefinitionSchema.safeParse(definition).success, false)
}
const operation = (definition: ApiAppDefinitionInput) => definition.operations[0]! as Record<string, unknown> & {
  input: Record<string, Record<string, unknown>>
}

test('a valid definition parses, and every shipped definition does', () => {
  assert.equal(ApiAppDefinitionSchema.safeParse(valid()).success, true)
  assert.deepEqual(API_APP_DEFINITIONS.map((definition) => definition.slug), [
    'brave-search', 'discord', 'freshdesk', 'zendesk', 'telegram', 'wordpress', 'woocommerce', 'shopify', 'square',
    'quickbooks-online', 'mailchimp', 'vercel', 'bamboohr', 'linkedin', 'twilio', 'whatsapp-business', 'google-ads',
  ])
  assert.equal(findApiAppDefinition('discord')?.auth.method, 'api_key')
  assert.equal(findApiAppDefinition('nope'), null)
  assert.equal(new Set(API_APP_DEFINITIONS.map((definition) => definition.catalogId)).size, API_APP_DEFINITIONS.length)
})

test('an input property that names no place to go fails', () => {
  fails((definition) => { delete operation(definition).input.fields!.in })
  fails((definition) => { operation(definition).input.fields!.in = 'header' })
})

test('an unknown effect fails', () => {
  fails((definition) => { operation(definition).effect = 'delete' })
  fails((definition) => { operation(definition).effect = 'pay' })
})

test('a path placeholder with no required path input fails, and so does a path input the template lacks', () => {
  fails((definition) => { operation(definition).path = '/items/{item_id}/{part}' })
  fails((definition) => { operation(definition).input.item_id!.required = false })
  fails((definition) => { operation(definition).input.item_id!.in = 'query' })
  fails((definition) => { operation(definition).path = '/items' })
  fails((definition) => { operation(definition).path = '/items/../{item_id}' })
  fails((definition) => { operation(definition).path = '/items/x{item_id}' })
})

test('a base that is not HTTPS, or carries credentials, a query or a trailing slash, fails', () => {
  for (const baseUrl of [
    'http://api.example.com/v1', 'ftp://api.example.com', 'https://user:pw@api.example.com', 'https://api.example.com/v1?x=1',
    'https://api.example.com/v1#x', 'https://api.example.com/v1/', 'api.example.com/v1',
  ]) fails((definition) => { definition.baseUrl = baseUrl })
})

test('the other closed rules fail too', () => {
  fails((definition) => { operation(definition).input.fields!.in = 'body' })
  fails((definition) => { operation(definition).extra = true })
  fails((definition) => { definition.check = { operation: 'item_get', arguments: { item_id: 'abc' } } })
  fails((definition) => { definition.check = { operation: 'missing', arguments: {} } })
  fails((definition) => { definition.headers = { Authorization: 'Bearer fixed' } })
  fails((definition) => { definition.auth = { method: 'api_key', headerName: 'X-Key', valuePrefix: '' }
    definition.headers = { 'x-key': 'fixed' } })
  fails((definition) => { definition.operations = [...definition.operations, ...definition.operations] })
  fails((definition) => { operation(definition).effect = 'write'; definition.check.operation = 'item_get' })
})

test('an operation\'s call schema and advertised schema come from the same declaration', () => {
  const [item] = ApiAppDefinitionSchema.parse(valid()).operations
  assert.ok(item)
  const input = operationInputSchema(item)
  assert.equal(input.safeParse({ item_id: '12' }).success, true)
  assert.equal(input.safeParse({ item_id: '1x' }).success, false)
  assert.equal(input.safeParse({ item_id: '12', other: 1 }).success, false)
  assert.equal(input.safeParse({}).success, false)
  assert.deepEqual(operationJsonSchema(item), {
    type: 'object', additionalProperties: false, required: ['item_id'],
    properties: {
      item_id: { type: 'string', description: 'Item id.', maxLength: 20, pattern: '^[0-9]+$' },
      fields: { type: 'string', description: 'Fields to return.', maxLength: 100 },
    },
  })
})

// ─── Sign-in methods, connection fields and nested bodies ───────────────────

const withFields = (definition: ApiAppDefinitionInput & Record<string, unknown>) => {
  definition.connectionFields = [{ key: 'subdomain', kind: 'subdomain', pattern: '^[a-z0-9-]{1,63}$',
    example: 'acme', required: true }]
  definition.baseUrl = 'https://{subdomain}.example.com/api'
}

test('a base or sign-in address may name only declared fields, where their kind belongs', () => {
  const ok = valid() as ApiAppDefinitionInput & Record<string, unknown>
  withFields(ok)
  assert.equal(ApiAppDefinitionSchema.safeParse(ok).success, true)
  fails((definition) => { definition.baseUrl = 'https://{subdomain}.example.com/api' })
  fails((definition) => { withFields(definition); definition.baseUrl = 'https://{tenant}.example.com/api' })
  fails((definition) => { withFields(definition); definition.baseUrl = 'https://api.example.com/{subdomain}' })
  fails((definition) => {
    withFields(definition)
    definition.auth = { method: 'oauth2', authorizationUrl: 'https://{region}.example.com/oauth/authorize',
      tokenUrl: 'https://{subdomain}.example.com/oauth/token', scopes: [], clientSource: 'operator_or_instance' }
  })
})

test('a connection field outside the closed vocabulary fails', () => {
  fails((definition) => {
    withFields(definition)
    ;(definition.connectionFields as Array<Record<string, unknown>>)[0]!.kind = 'region'
  })
  fails((definition) => {
    withFields(definition)
    ;(definition.connectionFields as Array<Record<string, unknown>>)[0]!.label = 'Your subdomain'
  })
})

test('an OAuth definition never carries a client, and Basic sign-in names exactly one credential half', () => {
  const oauth = { method: 'oauth2', authorizationUrl: 'https://example.com/oauth/authorize',
    tokenUrl: 'https://example.com/oauth/token', scopes: ['read'], clientSource: 'operator_or_instance' }
  const ok = valid() as ApiAppDefinitionInput & Record<string, unknown>
  ok.auth = oauth as ApiAppDefinitionInput['auth']
  assert.equal(ApiAppDefinitionSchema.safeParse(ok).success, true)
  fails((definition) => { definition.auth = { ...oauth, clientSecret: 'shh' } as never })
  fails((definition) => { definition.auth = { ...oauth, clientId: 'nessie' } as never })
  fails((definition) => { definition.auth = { ...oauth, clientSource: 'entry' } as never })
  fails((definition) => { definition.auth = { method: 'basic', username: { from: 'credential' },
    password: { from: 'credential' } } })
  fails((definition) => { definition.auth = { method: 'basic', username: { from: 'fixed', value: 'a:b' },
    password: { from: 'credential' } } })
  fails((definition) => { definition.auth = { method: 'path_token', segmentPrefix: 'bot/' } })
})

test('a body path that collides with another property fails, and a list goes only in the body', () => {
  const post = (input: Record<string, unknown>) => (definition: ApiAppDefinitionInput & Record<string, unknown>) => {
    definition.operations = [...definition.operations, { name: 'item_update', title: 'Update', description: 'Update.',
      effect: 'write', method: 'PUT', path: '/items', input } as never]
  }
  const text = { type: 'string', required: true, maxLength: 10, description: 'Text.' }
  const ok = valid() as ApiAppDefinitionInput & Record<string, unknown>
  post({ a: { ...text, in: 'body', path: 'item.note.body' }, b: { ...text, in: 'body', path: 'item.note.title' } })(ok)
  assert.equal(ApiAppDefinitionSchema.safeParse(ok).success, true)
  fails(post({ a: { ...text, in: 'body', path: 'item.note' }, b: { ...text, in: 'body', path: 'item.note.body' } }))
  fails(post({ a: { ...text, in: 'body', path: 'item' }, item: { ...text, in: 'body' } }))
  fails(post({ a: { ...text, in: 'query', path: 'item.note' } }))
  fails(post({ a: { ...text, in: 'body', path: 'item..note' } }))
  fails(post({ a: { type: 'array', in: 'query', required: true, maxItems: 3, description: 'List.',
    items: { type: 'string', maxLength: 5 } } }))
  fails(post({ a: { type: 'array', in: 'body', required: true, maxItems: 3, description: 'List.',
    items: { type: 'boolean' } } }))
})

test('the three new definitions parse with the documented sign-in and the right effects', () => {
  const effects = (slug: string) => Object.fromEntries((findApiAppDefinition(slug)?.operations ?? [])
    .map((operation) => [operation.name, operation.effect]))
  assert.deepEqual(findApiAppDefinition('freshdesk')?.auth,
    { method: 'basic', username: { from: 'credential' }, password: { from: 'fixed', value: 'X' } })
  assert.equal(findApiAppDefinition('zendesk')?.auth.method, 'oauth2')
  assert.deepEqual(findApiAppDefinition('telegram')?.auth, { method: 'path_token', segmentPrefix: 'bot' })
  assert.deepEqual(effects('freshdesk'), { agent_me: 'read', tickets_list: 'read', ticket_get: 'read',
    ticket_conversations_list: 'read', contacts_list: 'read', contact_get: 'read', ticket_reply: 'write',
    ticket_note_add: 'write' })
  assert.deepEqual(effects('zendesk'), { user_me: 'read', tickets_list: 'read', ticket_get: 'read',
    ticket_comments_list: 'read', users_list: 'read', user_get: 'read', search: 'read', ticket_comment_add: 'write' })
  assert.deepEqual(effects('telegram'), { bot_get: 'read', updates_list: 'read', chat_get: 'read', message_send: 'write' })
  for (const slug of ['freshdesk', 'zendesk', 'telegram']) {
    const definition = findApiAppDefinition(slug)
    assert.equal(definition?.operations.find((operation) => operation.name === definition.check.operation)?.effect, 'read')
  }
})
