import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { clientFieldValueEditable, clientFieldValueValid } from '../clients-field-values.js'

const field = (type: string, config?: Record<string, unknown>) => ({ type, config, multiple: false,
  required: false, options: [] })
test('live types decide composite controls; unrelated JSON is not a personal name', () => {
  const json = field('json', { schema: { type: 'object', properties: { full: { type: 'integer' } } } })
  assert.equal(clientFieldValueValid(json, { full: 17, retained: true }), true)
  assert.equal(clientFieldValueEditable(field('personal_name'), { full: 17 }), false)
  assert.equal(clientFieldValueEditable(field('json', { schema: { $ref: 'https://remote.test/schema' } }), null), false)
  assert.equal(clientFieldValueValid(field('currency', { fixedCurrency: 'EUR' }),
    { amount: '125.25', currency: 'GBP' }), false)
})

test('required, clear and empty-list semantics are distinct and every composite member is validated', () => {
  assert.equal(clientFieldValueValid(field('location'), { city: '東京' }), true)
  assert.equal(clientFieldValueValid({ ...field('location'), multiple: true }, [{ city: 'Paris' }, { lat: 100 }]), false)
  assert.equal(clientFieldValueValid(field('text'), null), true)
  assert.equal(clientFieldValueValid({ ...field('text'), required: true }, null), false)
  assert.equal(clientFieldValueValid({ ...field('text'), multiple: true, required: true }, []), false)
  assert.equal(clientFieldValueValid({ ...field('text'), multiple: true }, []), true)
  assert.equal(clientFieldValueValid(field('decimal'), '99999999999999999999.1234'), true)
  assert.equal(clientFieldValueValid(field('decimal'), 1.2345), false)
  assert.equal(clientFieldValueValid(field('decimal'), '1.23456'), false)
})

test('native domain fields validate plain hostnames while ordinary text fields remain free-form', () => {
  const domains = { ...field('text', { nativeType: 'domain' }), multiple: true }
  assert.equal(clientFieldValueValid(domains, ['example.com', 'sub.example.co.uk', 'bücher.de']), true)
  assert.equal(clientFieldValueValid(domains, ['not-a-url']), false)
  assert.equal(clientFieldValueValid(domains, ['https://example.com']), false)
  assert.equal(clientFieldValueValid(domains, ['example.com/path']), false)
  assert.equal(clientFieldValueValid(domains, ['127.0.0.1']), false)
  assert.equal(clientFieldValueValid(field('text'), 'not-a-url'), true)
})
