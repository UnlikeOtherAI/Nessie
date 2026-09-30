import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { clientJsonForm, clientJsonValueValid } from '../clients-json-form.js'

test('bounded structured JSON supports required, nullable, choices and repeatable values', () => {
  const shape = clientJsonForm({ type: 'object', properties: {
    label: { type: 'string', minLength: 1, maxLength: 80 },
    count: { type: ['integer', 'null'], minimum: 0, maximum: 10 },
    links: { type: 'array', maxItems: 3, items: { type: 'string', format: 'uri' } },
    preferred: { type: 'boolean', enum: [true, false] },
  }, required: ['label'], additionalProperties: false })
  assert.ok(shape)
  assert.equal(clientJsonValueValid(shape, { label: 'Office', count: null,
    links: ['https://example.test'], preferred: false }), true)
  for (const value of [{ count: 1 }, { label: '' }, { label: 'Office', count: 1.5 },
    { label: 'Office', count: 11 }, { label: 'Office', links: ['bad'] }, { label: 'Office', unknown: true }]) {
    assert.equal(clientJsonValueValid(shape, value), false)
  }
})

test('remote refs, compositions, unknown constraints and arbitrary arrays are read-only', () => {
  for (const schema of [{ $ref: 'https://example.test/schema' }, { type: 'string', pattern: '^a' },
    { type: 'string', anyOf: [{ type: 'string' }] }, { type: 'object', patternProperties: {} },
    { type: 'array' }, { type: 'array', items: { type: 'string' }, maxItems: 51 },
    { type: 'object', properties: {}, required: ['missing'] }, { type: ['number', 'string'] }]) {
    assert.equal(clientJsonForm(schema), null)
  }
})

test('depth and property budgets apply to the whole form, not each branch', () => {
  let schema: unknown = { type: 'string' }
  for (let depth = 0; depth < 3; depth++) schema = { type: 'array', items: schema }
  assert.ok(clientJsonForm(schema))
  assert.equal(clientJsonForm({ type: 'array', items: schema }), null)
  const properties = Object.fromEntries(Array.from({ length: 101 }, (_, index) => [String(index), { type: 'string' }]))
  assert.equal(clientJsonForm({ type: 'object', properties }), null)
})

test('unknown members remain valid only when the authoritative schema permits them', () => {
  const shape = clientJsonForm({ type: 'object', properties: { full: { type: 'string' } } })
  assert.ok(shape)
  assert.equal(clientJsonValueValid(shape, { full: 'An unrelated JSON field', original: { retained: true } }), true)
  assert.equal(clientJsonValueValid(shape, { full: 17 }), false)
})

test('byte bounds, finite numbers, ISO dates and exact nullable enum values are checked', () => {
  const unrestricted = clientJsonForm({ type: 'object', properties: {} })
  assert.ok(unrestricted)
  assert.equal(clientJsonValueValid(unrestricted, { oversized: 'é'.repeat(40000) }), false)
  assert.equal(clientJsonValueValid(unrestricted, { retained: NaN }), false)
  assert.equal(clientJsonValueValid(unrestricted, { retained: undefined }), false)
  const date = clientJsonForm({ type: 'string', format: 'date' })
  assert.ok(date)
  assert.equal(clientJsonValueValid(date, '2026-02-29'), false)
  const choice = clientJsonForm({ type: ['string', 'null'], enum: [null, 'a'] })
  assert.ok(choice)
  assert.equal(clientJsonValueValid(choice, null), true)
  assert.equal(clientJsonValueValid(choice, 'b'), false)
  const nonNullChoice = clientJsonForm({ type: ['string', 'null'], enum: ['a'] })
  assert.ok(nonNullChoice)
  assert.equal(clientJsonValueValid(nonNullChoice, null), false)
  const number = clientJsonForm({ type: 'number' })
  assert.ok(number)
  assert.equal(clientJsonValueValid(number, Infinity), false)
})
