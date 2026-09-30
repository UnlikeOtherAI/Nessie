import assert from 'node:assert/strict'
import test from 'node:test'
import Ajv2020 from 'ajv/dist/2020.js'
import {
  parseScreenBar, parseScreenBarMessage, screenBarFixtures,
  screenBarJsonSchema, screenBarMessageJsonSchema,
} from '../src/index'

const ajv = new Ajv2020({ strict: false, strictNumbers: true })
const validate = ajv.compile(screenBarJsonSchema)
const validateMessage = ajv.compile(screenBarMessageJsonSchema)
const clone = <T>(value: T): T => structuredClone(value)

test('every host fixture satisfies the schema and the parser', () => {
  for (const [name, bar] of Object.entries(screenBarFixtures)) {
    assert.equal(validate(bar), true, `${name}: ${JSON.stringify(validate.errors)}`)
    assert.deepEqual(parseScreenBar(bar), bar)
    const message = { type: 'nessie:screen-bar', contentGeneration: 'document:1', layerKey: name === 'shell' ? 'shell' : `channels:1:${name}`, bar }
    assert.equal(validateMessage(message), true, JSON.stringify(validateMessage.errors))
    assert.deepEqual(parseScreenBarMessage(message), message)
  }
})

test('schema and parser refuse malformed fields, unknown kinds and extra properties identically', () => {
  const source = screenBarFixtures.detail!
  const malformed: unknown[] = [null, [], 'title', {}, { ...source, subtitle: false },
    { ...source, leading: { kind: 'root', label: 'Team' } }, { ...source, version: 1 },
    { ...source, items: [{ ...source.items[0], kind: 'custom' }] },
    { ...source, items: [{ ...source.items[0], icon: 'unknown' }] },
    { ...source, items: [{ ...source.items[0], badge: -1 }] },
    { ...source, items: [{ ...source.items[0], badge: 1.5 }] },
    { ...source, items: [{ ...source.items[0], perform: () => undefined }] },
    { ...source, items: [{ ...source.items[0], submit: null }] },
    { ...source, items: [{ ...source.items[1], external: null }] },
    { ...source, items: [{ ...source.items[2], checked: null }] },
    { ...source, items: [{ ...source.items[0], priority: Infinity }] },
    { ...source, items: [{ ...source.items[0], primary: true }, { ...source.items[1], primary: true }] },
    { ...source, items: [{ ...screenBarFixtures['channels-root']!.items.at(-1), icon: 'users' }] },
  ]
  for (const value of malformed) {
    assert.equal(validate(value), false, JSON.stringify(value))
    assert.equal(parseScreenBar(value), null, JSON.stringify(value))
  }
  const menu = source.items.find((item) => item.kind === 'menu')!
  assert.equal(menu.kind, 'menu')
  if (menu.kind !== 'menu') return
  for (const entry of [
    { kind: 'item', id: 'bad', label: 'Bad' },
    { ...menu.entries[0], checkbox: null },
    { kind: 'separator', id: 'sep', label: 'Separator' },
    { kind: 'note', id: 'note', label: 3 },
  ]) {
    const value = { ...source, items: [{ ...menu, entries: [entry] }] }
    assert.equal(validate(value), false)
    assert.equal(parseScreenBar(value), null)
  }
})

test('the parser enforces unique IDs within bars and menus', () => {
  const source = clone(screenBarFixtures.detail!)
  source.items[1]!.id = source.items[0]!.id
  assert.equal(validate(source), true, 'standard JSON Schema cannot constrain uniqueness by an ID property')
  assert.equal(parseScreenBar(source), null)
  const menu = clone(screenBarFixtures['channels-root']!)
  const item = menu.items[0]!
  assert.equal(item.kind, 'menu')
  if (item.kind !== 'menu') return
  item.entries[1]!.id = item.entries[0]!.id
  assert.equal(validate(menu), true, 'different menu kinds with the same ID require semantic validation')
  assert.equal(parseScreenBar(menu), null)
})

test('the envelope accepts empty layers and shell, refusing old flat and versioned messages', () => {
  for (const layerKey of [null, 'shell', 'channels:0:root']) {
    const message = { type: 'nessie:screen-bar', contentGeneration: 'document:1', layerKey, bar: null }
    assert.equal(validateMessage(message), true)
    assert.deepEqual(parseScreenBarMessage(message), message)
  }
  for (const message of [
    { type: 'nessie:screen-bar', contentGeneration: 'document:1', layerKey: null, bar: screenBarFixtures.detail },
    { type: 'nessie:screen-bar', contentGeneration: 'document:1', layerKey: '', bar: null },
    { type: 'nessie:screen-bar', contentGeneration: 'document:1', layerKey: 'shell', bar: null, version: 1 },
    { type: 'nessie:screen-bar', contentGeneration: 'document:1', layerKey: 'shell', hasDescriptor: false, title: '', back: null, actions: [] },
  ]) {
    assert.equal(validateMessage(message), false)
    assert.equal(parseScreenBarMessage(message), null)
  }
})
