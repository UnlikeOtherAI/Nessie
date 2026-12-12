import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CAPABILITY_USE_TOOL_ID,
  capabilityWorkerSchemaRoom,
  catalogSchemaRoom,
  DEFAULT_CATALOG_SCHEMA_ROOM,
  ToolCatalog,
  type CatalogOperation,
} from '../src/tool-catalog.js'

const operation = (id: string, padding = 0, capabilityId = 'mail',
  brief = 'Read and send mail using an authorized account.'): CatalogOperation => ({
  capabilityId, capabilityLabel: capabilityId, capabilityBrief: brief,
  descriptor: { toolName: id, description: `Use ${id}.`, inputSchema: { type: 'object',
    ...(padding ? { properties: { body: { type: 'string', description: 'x'.repeat(padding) } } } : {}) } },
  summary: `Use ${id}`,
})

test('the room for loaded schemas is a quarter of the real window, with no fixed ceiling or floor', () => {
  assert.deepEqual(catalogSchemaRoom(1_000_000), { bytes: 1_000_000, tokens: 250_000 })
  assert.deepEqual(catalogSchemaRoom(200_000), { bytes: 200_000, tokens: 50_000 })
  assert.deepEqual(catalogSchemaRoom(8_192), { bytes: 8_192, tokens: 2_048 })
  assert.deepEqual(DEFAULT_CATALOG_SCHEMA_ROOM, { bytes: 64_000, tokens: 16_000 })
  // A capability worker carries one group beside a short task: half its window.
  assert.deepEqual(capabilityWorkerSchemaRoom(200_000), { bytes: 400_000, tokens: 100_000 })
})

test('a large window loads a wide selection at once; a small one loads what fits and names the rest', () => {
  const members = ['a', 'b', 'c', 'd'].map((id) => operation(id, 8_500))
  const wide = catalogSchemaRoom(200_000)
  const large = new ToolCatalog(members, wide.bytes, [], wide.tokens)
  const all = large.execute({ action: 'load', operationIds: ['a', 'b', 'c', 'd'] })
  assert.deepEqual([all.success, all.loaded], [true, ['a', 'b', 'c', 'd']])

  const narrow = catalogSchemaRoom(32_768)
  const small = new ToolCatalog(members, narrow.bytes, [], narrow.tokens)
  const partial = small.execute({ action: 'load', operationIds: ['a', 'b', 'c', 'd'] })
  assert.equal(partial.success, true, 'a full room is never a refusal')
  assert.deepEqual(partial.loaded, ['a', 'b', 'c'])
  assert.deepEqual(JSON.parse(partial.output).notLoaded, ['d'])
  // Loading the rest later releases the least recently used, not the one in use.
  small.markUsed('a')
  const rest = small.execute({ action: 'load', operationIds: ['d'] })
  assert.deepEqual([rest.success, JSON.parse(rest.output).released], [true, ['b']])
  assert.deepEqual(small.snapshot().activeIds, ['a', 'c', 'd'])
  assert.ok(small.snapshot().schemaBytes <= narrow.bytes)
})

test('more than twenty operations load in one call', () => {
  const members = Array.from({ length: 30 }, (_, index) => operation(`op_${index}`))
  const catalog = new ToolCatalog(members)
  const result = catalog.execute({ action: 'load', operationIds: members.map((item) => item.descriptor.toolName) })
  assert.equal(result.success, true)
  assert.equal(catalog.snapshot().activeIds.length, 30)
})

test('construction and discovery never throw for size; they make room instead', () => {
  const tiny = catalogSchemaRoom(2_000)
  // The door alone is larger than this room: it stays, and nothing fails.
  const door = { ...operation(CAPABILITY_USE_TOOL_ID, 4_000), capabilityId: 'agents' }
  const catalog = new ToolCatalog([door, operation('read', 200)], tiny.bytes, [], tiny.tokens)
  assert.deepEqual(catalog.snapshot().activeIds, [CAPABILITY_USE_TOOL_ID])
  const wide = catalogSchemaRoom(16_000)
  const growing = new ToolCatalog([operation('read', 1_000)], wide.bytes, [], wide.tokens)
  growing.execute({ action: 'load', operationIds: ['read'] })
  assert.doesNotThrow(() => growing.addOperations(Array.from({ length: 400 }, (_, index) =>
    operation(`found_${index}`, 1_000, `capability_${String(index).padStart(3, '0')}`, 'b'.repeat(600)))))
  assert.ok(growing.hasOperation('found_399'))
  assert.ok(growing.snapshot().schemaBytes <= wide.bytes)
})

test('a long directory shortens its briefs, then lists IDs and points to list for the rest', () => {
  const capabilities = (count: number, brief: string) => new ToolCatalog(Array.from({ length: count }, (_, index) =>
    operation(`op_${index}`, 0, `capability_${String(index).padStart(4, '0')}`, brief)))
  const short = capabilities(100, `${'Explain the brief. '.repeat(30)}END_OF_BRIEF`).snapshot().instructions
  assert.doesNotMatch(short, /END_OF_BRIEF/)
  assert.match(short, /capability_0099: Explain the brief\./)
  const ids = capabilities(5_000, 'Brief.').snapshot().instructions
  assert.ok(new TextEncoder().encode(ids).length <= 26_000)
  assert.match(ids, /^Scoped capability directory/)
  assert.match(ids, /more capabilities: page through them with tool_catalog list\./)
})

test('a resume restores the selection that fits the room, in order', () => {
  const room = catalogSchemaRoom(32_768)
  const catalog = new ToolCatalog(['a', 'b', 'c', 'd'].map((id) => operation(id, 8_500)), room.bytes, [], room.tokens)
  catalog.restore(['d', 'c', 'b', 'a'])
  assert.deepEqual(catalog.snapshot().activeIds, ['b', 'c', 'd'])
})
