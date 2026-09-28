import assert from 'node:assert/strict'
import test from 'node:test'

import { ToolCatalog, type CatalogOperation } from '../src/tool-catalog.js'

const operation = (id: string, schema: Record<string, unknown> = { type: 'object' }): CatalogOperation => ({
  capabilityId: 'mail', capabilityLabel: 'Mail',
  capabilityBrief: 'Read and send mail using an authorized account.',
  descriptor: { toolName: id, description: `Use ${id} with the authorized account.`,
    inputSchema: schema },
  summary: `Use ${id}`,
})

test('briefs and guides are discoverable without loading schemas', () => {
  const catalog = new ToolCatalog([operation('send'), operation('read')])
  const initial = catalog.snapshot()
  assert.deepEqual(initial.activeIds, [])
  assert.deepEqual(initial.descriptors.map((d) => d.toolName), ['tool_catalog'])
  assert.match(initial.instructions, /Read and send mail/)
  const guide = catalog.execute({ action: 'open', capabilityId: 'mail' })
  assert.equal(guide.success, true)
  assert.deepEqual(JSON.parse(guide.output).operations.map((item: { id: string }) => item.id),
    ['read', 'send'])
  assert.doesNotMatch(guide.output, /inputSchema/)
})

test('load, release and restore preserve exact stable descriptors within a byte budget', () => {
  const catalog = new ToolCatalog([operation('send'), operation('read')])
  assert.equal(catalog.execute({ action: 'load', operationIds: ['send', 'read'] }).success, true)
  const loaded = catalog.snapshot()
  assert.deepEqual(loaded.activeIds, ['read', 'send'])
  assert.ok(loaded.schemaBytes <= 24_000)
  assert.equal(catalog.execute({ action: 'release', operationIds: ['read'] }).success, true)
  assert.deepEqual(catalog.snapshot().activeIds, ['send'])
  catalog.restore(['read', 'revoked'])
  assert.deepEqual(catalog.snapshot().activeIds, ['read'])
})

test('an oversized schema never enters the provider declaration or a tool result', () => {
  const catalog = new ToolCatalog([
    operation('normal'), operation('huge', {
      type: 'object', properties: { body: { type: 'string', description: 'x'.repeat(50_000) } },
    }),
  ])
  const before = catalog.snapshot()
  const refusal = catalog.execute({ action: 'load', operationIds: ['huge'] })
  assert.equal(refusal.success, false)
  assert.equal(JSON.parse(refusal.output).reason, 'schema_budget')
  assert.deepEqual(catalog.snapshot(), before)
  assert.equal(catalog.execute({ action: 'load', operationIds: ['normal'] }).success, true)
  assert.ok(catalog.snapshot().descriptors.every((d) => d.toolName !== 'huge'))
})

test('catalogs isolate parent and child selection', () => {
  const entries = [operation('send')]
  const parent = new ToolCatalog(entries)
  const child = new ToolCatalog(entries)
  child.execute({ action: 'load', operationIds: ['send'] })
  assert.deepEqual(parent.snapshot().activeIds, [])
  assert.deepEqual(child.snapshot().activeIds, ['send'])
})

test('reference guides page complete descriptions without introducing callable authority', () => {
  const guide = 'A'.repeat(12_000)
  const catalog = new ToolCatalog([], undefined, [{ capabilityId: 'design',
    capabilityLabel: 'Design', capabilityBrief: 'Inspect available design choices.',
    entries: [{ id: 'choice', summary: 'Choice', guide }] }])
  assert.deepEqual(catalog.snapshot().descriptors.map((item) => item.toolName), ['tool_catalog'])
  let cursor: number | null = 0
  let recovered = ''
  while (cursor !== null) {
    const result = catalog.execute({ action: 'open', capabilityId: 'design', cursor })
    assert.equal(result.success, true)
    assert.ok(new TextEncoder().encode(result.output).length <= 8_000)
    const page = JSON.parse(result.output) as { operations: Array<{ guide: string }>; nextCursor: number | null }
    recovered += page.operations.map((entry) => entry.guide).join('')
    cursor = page.nextCursor
  }
  assert.equal(recovered, guide)
  assert.equal(catalog.execute({ action: 'load', operationIds: ['choice'] }).success, false)
})

test('fresh availability revisions and restored selection reject removed operations', () => {
  const first = new ToolCatalog([operation('read')])
  first.execute({ action: 'load', operationIds: ['read'] })
  const second = new ToolCatalog([operation('read', { type: 'object', properties: { changed: true } })])
  assert.notEqual(first.snapshot().revision.split(':')[0], second.snapshot().revision.split(':')[0])
  const revoked = new ToolCatalog([])
  revoked.restore(first.snapshot().activeIds)
  assert.deepEqual(revoked.snapshot().activeIds, [])
  assert.deepEqual(revoked.snapshot().descriptors, [])
})

test('dropping the last operation removes its empty capability from discovery', () => {
  const catalog = new ToolCatalog([operation('read')])
  catalog.dropOperations(['read'])
  assert.deepEqual(JSON.parse(catalog.execute({ action: 'list' }).output).capabilities, [])
  assert.deepEqual(catalog.snapshot().descriptors, [])
})

test('every paginated result budgets its full serialized envelope', () => {
  const entries = Array.from({ length: 30 }, (_, index) => ({
    ...operation(`op-${index}`), summary: 'S', descriptor: {
      ...operation(`op-${index}`).descriptor, description: 'x'.repeat(237),
    },
  }))
  const catalog = new ToolCatalog(entries)
  let cursor: number | null = 0
  let seen = 0
  while (cursor !== null) {
    const output = catalog.execute({ action: 'open', capabilityId: 'mail', cursor }).output
    assert.ok(new TextEncoder().encode(output).length <= 8_000)
    const page = JSON.parse(output) as { operations: unknown[]; nextCursor: number | null }
    seen += page.operations.length
    cursor = page.nextCursor
  }
  assert.equal(seen, 30)
})

test('unknown names and escaped guide text stay bounded with advancing pages', () => {
  const catalog = new ToolCatalog([operation('read', { type: 'object' })])
  const unknown = catalog.execute({ action: 'load', operationIds: ['x'.repeat(9_000)] })
  assert.equal(unknown.success, false)
  assert.ok(new TextEncoder().encode(unknown.output).length <= 8_000)
  const manyUnknown = catalog.execute({ action: 'load', operationIds: Array.from(
    { length: 20 }, (_, index) => `${'\u0000'.repeat(120)}${index}`) })
  assert.equal(manyUnknown.success, false)
  assert.ok(new TextEncoder().encode(manyUnknown.output).length <= 8_000)
  assert.equal((JSON.parse(manyUnknown.output) as { unknownCount: number }).unknownCount, 20)
  const escaped = new ToolCatalog([{ ...operation('read'), descriptor: {
    ...operation('read').descriptor, description: '\u0000'.repeat(1_800),
  } }])
  let cursor: number | null = 0
  let recovered = ''
  while (cursor !== null) {
    const output = escaped.execute({ action: 'open', capabilityId: 'mail', cursor }).output
    assert.ok(new TextEncoder().encode(output).length <= 8_000)
    const page = JSON.parse(output) as { operations: Array<{ guide: string }>;
      nextCursor: number | null }
    assert.ok(page.operations.length > 0)
    recovered += page.operations.map((entry) => entry.guide).join('')
    cursor = page.nextCursor
  }
  assert.equal(recovered, '\u0000'.repeat(1_800))
})

test('large active sets keep every receipt below the guide result cap', () => {
  const entries = Array.from({ length: 110 }, (_, index) =>
    operation(`long_operation_${String(index).padStart(3, '0')}_${'a'.repeat(70)}`))
  const catalog = new ToolCatalog(entries, 50_000, [], 12_000)
  let compactReceipts = 0
  for (let index = 0; index < entries.length; index += 10) {
    const result = catalog.execute({ action: 'load', operationIds: entries.slice(index, index + 10)
      .map((entry) => entry.descriptor.toolName) })
    assert.equal(result.success, true)
    assert.ok(new TextEncoder().encode(result.output).length <= 8_000)
    if (!('activeIds' in JSON.parse(result.output) as object)) compactReceipts += 1
  }
  assert.ok(compactReceipts > 0)
  assert.equal(catalog.snapshot().activeIds.length, entries.length)
  const release = catalog.execute({ action: 'release', operationIds: [entries[0]!.descriptor.toolName] })
  assert.ok(new TextEncoder().encode(release.output).length <= 8_000)
})
