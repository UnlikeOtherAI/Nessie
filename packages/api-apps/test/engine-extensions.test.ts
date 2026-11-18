import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ApiAppDefinitionSchema,
  findApiAppDefinition,
  operationInputSchema,
  operationJsonSchema,
  type ApiAppDefinitionInput,
} from '../src/index.js'

/**
 * The third tranche's schema extensions: fixed values an operation always
 * sends, query parameter names, numbers, lists of flat objects, mixed-case
 * body paths and a Basic half taken from a connection field. Each is closed,
 * and each refusal is checked here.
 */

type Mutable = ApiAppDefinitionInput & Record<string, unknown>
const text = { type: 'string', required: true, maxLength: 50, description: 'Text.' } as const

const base = (operation: Record<string, unknown>): Mutable => ({
  slug: 'example', catalogId: '6b0e1d2c-3f4a-4b5c-8d6e-7f8091a2b3c4', name: 'Example', vendor: 'Example Inc',
  website: 'https://example.com', documentation: 'https://example.com/docs', categories: ['productivity'],
  listing: { shortDescription: 'Example.', longDescription: 'Example.', tags: [], aliases: [] },
  auth: { method: 'bearer' }, baseUrl: 'https://api.example.com/v1',
  operations: [
    { name: 'ping', title: 'Ping', description: 'Ping.', effect: 'read', method: 'GET', path: '/ping', input: {} },
    { name: 'item_create', title: 'Create', description: 'Create an item.', effect: 'write', method: 'POST',
      path: '/items', input: {}, ...operation },
  ],
  check: { operation: 'ping', arguments: {} },
}) as Mutable
const parses = (operation: Record<string, unknown>) => ApiAppDefinitionSchema.safeParse(base(operation)).success

test('a fixed body value parses beside inputs that land elsewhere, and is advertised nowhere', () => {
  const operation = { input: { content: { ...text, in: 'body' } }, fixed: { body: { 'allowed_mentions.parse': [] } } }
  assert.equal(parses(operation), true)
  const [, parsed] = ApiAppDefinitionSchema.parse(base(operation)).operations
  assert.deepEqual(parsed?.fixed, { query: {}, body: { 'allowed_mentions.parse': [] } })
  assert.deepEqual(Object.keys((operationJsonSchema(parsed!).properties as object)), ['content'])
  assert.equal(operationInputSchema(parsed!).safeParse({ content: 'x', allowed_mentions: { parse: ['everyone'] } })
    .success, false)
})

test('a fixed value may not share a place with an input, nor lie inside or around one', () => {
  for (const [input, fixed] of [
    [{ allowed_mentions: { ...text, in: 'body' } }, { allowed_mentions: 'x' }],
    [{ parse: { ...text, in: 'body', path: 'allowed_mentions.parse' } }, { 'allowed_mentions.parse': [] }],
    [{ mentions: { ...text, in: 'body', path: 'allowed_mentions' } }, { 'allowed_mentions.parse': [] }],
    [{ parse: { ...text, in: 'body', path: 'allowed_mentions.parse' } }, { allowed_mentions: 'none' }],
  ] as const) assert.equal(parses({ input, fixed: { body: fixed } }), false, JSON.stringify(fixed))
  assert.equal(parses({ input: {}, fixed: { body: { a: 1, 'a.b': 2 } } }), false)
})

test('GET carries no fixed body, and a fixed value is a scalar or a short list of scalars', () => {
  assert.equal(parses({ method: 'GET', fixed: { body: { status: 'draft' } } }), false)
  assert.equal(parses({ fixed: { body: { status: { nested: true } } } }), false)
  assert.equal(parses({ fixed: { body: { list: [{ a: 1 }] } } }), false)
  assert.equal(parses({ fixed: { body: { list: Array.from({ length: 21 }, () => 1) } } }), false)
  assert.equal(parses({ fixed: { body: { 'bad path': 1 } } }), false)
  assert.equal(parses({ fixed: { body: { status: 'draft', count: 2, on: false, tags: ['a', 1, true] } } }), true)
  assert.equal(parses({ fixed: { headers: { 'X-Extra': 'y' } } }), false)
})

test('a query parameter is sent once: by an input, under its own name or param, or by the definition', () => {
  const query = (param?: string) => ({ type: 'string', in: 'query', required: false, maxLength: 10,
    description: 'Q.', ...(param ? { param } : {}) })
  assert.equal(parses({ method: 'GET', input: { team_id: query('teamId') }, fixed: { query: { follow: 0 } } }), true)
  assert.equal(parses({ method: 'GET', input: { follow: query() }, fixed: { query: { follow: 0 } } }), false)
  assert.equal(parses({ method: 'GET', input: { team: query('follow') }, fixed: { query: { follow: 0 } } }), false)
  assert.equal(parses({ method: 'GET', input: { a: query('teamId'), b: query('teamId') } }), false)
  assert.equal(parses({ input: { a: { ...text, in: 'body', param: 'x' } } }), false)
  assert.equal(parses({ method: 'GET', input: { a: query('bad-name') } }), false)
  assert.equal(parses({ method: 'GET', fixed: { query: { q: { nested: 1 } } } }), false)
})

test('a body path may use the vendor\'s capitals, and numbers keep their bounds', () => {
  const amount = { type: 'number', in: 'body', path: 'Line.Amount', required: true, minimum: -10, maximum: 10.5,
    description: 'Amount.' }
  assert.equal(parses({ input: { amount, memo: { ...text, in: 'body', path: 'CustomerMemo.value' } } }), true)
  assert.equal(parses({ input: { amount: { ...amount, minimum: 11 } } }), false)
  assert.equal(parses({ input: { amount: { ...amount, path: '1Line' } } }), false)
  const [, parsed] = ApiAppDefinitionSchema.parse(base({ input: { amount } })).operations
  const schema = operationInputSchema(parsed!)
  assert.equal(schema.safeParse({ amount: 10.25 }).success, true)
  for (const amountValue of [10.6, Number.NaN, '1', Number.POSITIVE_INFINITY]) {
    assert.equal(schema.safeParse({ amount: amountValue }).success, false, String(amountValue))
  }
})

const lines = (items: Record<string, unknown>) => ({
  input: { lines: { type: 'array', in: 'body', path: 'Line', required: true, minItems: 1, maxItems: 5,
    description: 'Lines.', items } },
})

test('a listed object holds only its declared scalar fields, and its fixed values never collide with them', () => {
  const item = { type: 'object', fixed: { DetailType: 'SalesItemLineDetail' }, properties: {
    item_id: { ...text, path: 'SalesItemLineDetail.ItemRef.value' },
    amount: { type: 'number', path: 'Amount', required: true, minimum: 0, maximum: 100, description: 'Amount.' },
    note: { ...text, required: false },
  } }
  assert.equal(parses(lines(item)), true)
  const [, parsed] = ApiAppDefinitionSchema.parse(base(lines(item))).operations
  const schema = operationInputSchema(parsed!)
  assert.equal(schema.safeParse({ lines: [{ item_id: '1', amount: 5 }] }).success, true)
  for (const value of [
    [{ item_id: '1', amount: 5, DetailType: 'DiscountLineDetail' }], [{ item_id: '1' }], [], [{ item_id: '1',
      amount: 5, SalesItemLineDetail: {} }], Array.from({ length: 6 }, () => ({ item_id: '1', amount: 1 })),
  ]) assert.equal(schema.safeParse({ lines: value }).success, false, JSON.stringify(value))
  const advertised = (operationJsonSchema(parsed!).properties as Record<string, { items: Record<string, unknown> }>)
  assert.deepEqual(advertised.lines?.items.required, ['item_id', 'amount'])
  assert.equal(advertised.lines?.items.additionalProperties, false)
  assert.equal(JSON.stringify(advertised).includes('DetailType'), false)
  for (const bad of [
    { ...item, fixed: { Amount: 1 } },
    { ...item, fixed: { SalesItemLineDetail: 'x' } },
    { ...item, properties: { a: { ...text, path: 'X.y' }, b: { ...text, path: 'X' } } },
    // A listed object may hold one more list (messaging-ads-definitions.test.ts); that list's objects hold no list.
    { ...item, properties: { nested: { type: 'array', required: true, maxItems: 2, description: 'No.',
      items: { type: 'object', properties: { deeper: { type: 'array', required: true, maxItems: 1, description: 'No.',
        items: { type: 'string', maxLength: 5 } } } } } } },
    { ...item, properties: {} },
    { type: 'boolean' },
  ]) assert.equal(parses(lines(bad)), false, JSON.stringify(bad))
})

const field = (kind: string, required = true) => ({ key: 'userName', kind, pattern: '^[^:]{1,60}$',
  example: kind === 'account_email' ? 'shop@example.com' : 'shop-admin', required })

test('a Basic half from a field names a required username or email field the definition declares', () => {
  const withBasic = (fields: unknown[], username: Record<string, unknown>): Mutable => {
    const definition = base({})
    definition.auth = { method: 'basic', username, password: { from: 'credential', removeSpaces: true } } as never
    definition.connectionFields = fields as never
    return definition
  }
  const parse = (definition: Mutable) => ApiAppDefinitionSchema.safeParse(definition).success
  assert.equal(parse(withBasic([field('username')], { from: 'field', key: 'userName' })), true)
  assert.equal(parse(withBasic([field('account_email')], { from: 'field', key: 'userName' })), true)
  assert.equal(parse(withBasic([], { from: 'field', key: 'userName' })), false)
  assert.equal(parse(withBasic([field('database')], { from: 'field', key: 'userName' })), false)
  assert.equal(parse(withBasic([field('username', false)], { from: 'field', key: 'userName' })), false)
  assert.equal(parse(withBasic([field('username')], { from: 'credential' })), false)
  const twoFields = withBasic([field('username')], { from: 'field', key: 'userName' })
  twoFields.auth = { method: 'basic', username: { from: 'field', key: 'userName' },
    password: { from: 'field', key: 'userName' } } as never
  assert.equal(parse(twoFields), false)
  const spaced = base({})
  spaced.auth = { method: 'basic', username: { from: 'fixed', value: 'x' },
    password: { from: 'credential', removeSpaces: false } } as never
  assert.equal(parse(spaced), false)
})

test('Discord\'s message always turns every mention type off', () => {
  const send = findApiAppDefinition('discord')?.operations.find((operation) => operation.name === 'message_send')
  assert.deepEqual(send?.fixed, { query: {}, body: { 'allowed_mentions.parse': [] } })
  assert.equal(operationInputSchema(send!).safeParse({ channel_id: '1', content: 'x', allowed_mentions: {} }).success,
    false)
})
