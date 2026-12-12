import assert from 'node:assert/strict'
import test from 'node:test'

import { ToolCatalog, type CatalogOperation } from '../src/tool-catalog.js'

const operation = (id: string, capabilityId = 'mail'): CatalogOperation => ({
  capabilityId, capabilityLabel: capabilityId, capabilityBrief: `Use ${capabilityId}.`,
  descriptor: { toolName: id, description: `Use ${id}.`, inputSchema: { type: 'object' } },
  summary: id,
})

test('dynamic discovery refreshes the provider directory and withdraws stale capabilities', () => {
  const catalog = new ToolCatalog([operation('read')])
  const first = catalog.snapshot()
  catalog.addOperations([operation('local_read', 'local')])
  assert.match(catalog.snapshot().instructions, /local: Use local/)
  assert.notEqual(catalog.snapshot().revision, first.revision)
  assert.equal(catalog.execute({ action: 'load', operationIds: ['local_read'] }).success, true)
  catalog.dropOperations(['local_read'])
  assert.doesNotMatch(catalog.snapshot().instructions, /local: Use local/)
  assert.deepEqual(catalog.snapshot().activeIds, [])
})

test('a rejected dynamic batch cannot partially change discovery, and a large one is never refused', () => {
  const catalog = new ToolCatalog([operation('read')])
  catalog.execute({ action: 'load', operationIds: ['read'] })
  const before = catalog.snapshot()
  assert.throws(() => catalog.addOperations([
    operation('new'), { ...operation('read'), summary: 'changed' },
  ]), /changed within a run/)
  assert.deepEqual(catalog.snapshot(), before)
  const many = Array.from({ length: 100 }, (_, index) => ({
    ...operation(`new-${index}`, `cap-${index}`), capabilityBrief: 'x'.repeat(600),
  }))
  // A large discovery batch is never refused: it lands, the directory shortens its briefs, and the
  // operation already loaded stays loaded.
  assert.doesNotThrow(() => catalog.addOperations(many))
  assert.ok(catalog.hasOperation('new-99'))
  assert.deepEqual(catalog.snapshot().activeIds, before.activeIds)
  assert.match(catalog.snapshot().instructions, /cap-99: x{117}\.\.\./)
})

test('guides identify callable operations, reference text and operation groups explicitly', () => {
  const catalog = new ToolCatalog([
    operation('read'), { ...operation('app_read'), groupId: 'app', groupLabel: 'App' },
  ], undefined, [{ capabilityId: 'mail', capabilityLabel: 'Mail', capabilityBrief: 'Read mail.',
    entries: [{ id: 'guide:mail', summary: 'Guide', guide: 'Read then load read.' }] }])
  const page = JSON.parse(catalog.execute({ action: 'open', capabilityId: 'mail' }).output)
  assert.deepEqual(page.operations.map((entry: { id: string; kind: string }) => [entry.id, entry.kind]),
    [['group:app', 'group'], ['guide:mail', 'reference'], ['read', 'operation']])
  assert.equal(page.operations[0].groupId, 'app')
  assert.equal(catalog.execute({ action: 'load', operationIds: ['guide:mail'] }).success, false)
  assert.equal(catalog.execute({ action: 'load', operationIds: ['group:app'] }).success, false)
  assert.equal(catalog.execute({ action: 'load', capabilityId: 'mail', groupId: 'app' }).success, true)
  assert.deepEqual(catalog.snapshot().activeIds, ['app_read'])
})
