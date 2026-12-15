import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolCatalog, type CatalogOperation } from '../src/tool-catalog.js'

const operation = (name: string, groupId = 'kelpie'): CatalogOperation => ({
  capabilityId: 'local-computers', capabilityLabel: 'Local computers', capabilityBrief: 'Approved programs.',
  groupId, summary: `${name}: Browser operation.`,
  descriptor: { toolName: name, description: `${name}. ${'Detailed instructions. '.repeat(80)}`,
    inputSchema: { type: 'object', properties: { tab: { type: 'string' } } } },
})

test('a large catalog can find, jointly load and preserve exact selected schemas without reading every guide', () => {
  const wanted = ['kelpie_open_tab', 'kelpie_close_tab', 'kelpie_get_page_text']
  const operations = [...Array.from({ length: 156 }, (_, i) => operation(`unrelated_${i}`)),
    ...wanted.map(name => operation(name))]
  const catalog = new ToolCatalog(operations)
  const before = catalog.snapshot()
  const result = catalog.execute({ action: 'search', capabilityId: 'local-computers',
    groupId: 'kelpie', query: 'open_tab close_tab page_text' })
  assert.equal(result.success, true)
  const page = JSON.parse(result.output)
  assert.deepEqual(page.operations.map((entry: { id: string }) => entry.id).sort(), wanted.sort())
  assert.equal(page.nextCursor, null)
  assert.ok(Buffer.byteLength(result.output) < 2_000)
  assert.ok(page.operations.every((entry: { schemaBytes: number; schemaTokens: number }) =>
    entry.schemaBytes > 0 && entry.schemaTokens > 0))
  assert.doesNotMatch(result.output, /inputSchema|Detailed instructions/)
  assert.deepEqual(catalog.snapshot(), before)
  assert.equal(catalog.execute({ action: 'load', operationIds: wanted }).success, true)
  assert.deepEqual(catalog.snapshot().descriptors.slice(1), operations
    .filter(entry => wanted.includes(entry.descriptor.toolName))
    .sort((a, b) => a.descriptor.toolName.localeCompare(b.descriptor.toolName)).map(entry => entry.descriptor))
})

test('search pages a stable compact index without leaking other scopes or references', () => {
  const operations = Array.from({ length: 80 }, (_, i) => operation(`tab_${String(i).padStart(3, '0')}`))
  const catalog = new ToolCatalog([...operations, operation('tab_other', 'other')], undefined, [{
    capabilityId: 'local-computers', capabilityLabel: 'Local computers', capabilityBrief: 'Programs.',
    entries: [{ id: 'secret-guide', summary: 'tab instructions', guide: 'Reference-only content' }],
  }])
  let cursor: number | null = 0
  const seen: string[] = []
  while (cursor !== null) {
    const result = catalog.execute({ action: 'search', capabilityId: 'local-computers', groupId: 'kelpie', cursor })
    assert.equal(result.success, true)
    assert.ok(Buffer.byteLength(result.output) <= 8_000)
    const page = JSON.parse(result.output)
    seen.push(...page.operations.map((entry: { id: string }) => entry.id))
    cursor = page.nextCursor
  }
  assert.deepEqual(seen, operations.map(entry => entry.descriptor.toolName))
  const exact = JSON.parse(catalog.execute({ action: 'search', query: 'tab_000' }).output)
  assert.deepEqual(exact.operations.map((item: { id: string }) => item.id), ['tab_000'])
  catalog.dropOperations(['tab_000'])
  const remaining = JSON.parse(catalog.execute({ action: 'search', groupId: 'kelpie', query: 'tab_000' }).output)
  assert.equal(remaining.matchCount, 0)
  assert.match(remaining.advice, /No authorized operation in this scope has that ID/)
  assert.ok(remaining.operations.every((entry: { id: string }) => entry.id !== 'tab_000'))
  const unavailable = catalog.execute({ action: 'search', capabilityId: 'unavailable', query: 'tab' })
  assert.equal(unavailable.success, false)
  assert.equal(unavailable.selectionError?.reason, 'unknown_id')
  assert.equal(catalog.execute({ action: 'load', operationIds: ['tab_000'] }).success, false)
})

test('search handles unmatched and malformed queries and retains schema-budget enforcement', () => {
  const huge = operation('huge')
  huge.descriptor.inputSchema = { type: 'object', description: 'x'.repeat(70_000) }
  const catalog = new ToolCatalog([huge])
  assert.equal(JSON.parse(catalog.execute({ action: 'search', query: 'missing' }).output).matchCount, 0)
  for (const query of [12, 'x'.repeat(241)]) assert.equal(catalog.execute({ action: 'search', query }).success, false)
  assert.equal(JSON.parse(catalog.execute({ action: 'search', query: 'huge' }).output).operations[0].id, 'huge')
  assert.equal(catalog.execute({ action: 'load', operationIds: ['huge'] }).success, false)
  assert.deepEqual(catalog.snapshot().activeIds, [])
})

test('a qualified name fragment matches whole segments in the authorized group', () => {
  const catalog = new ToolCatalog([operation('kelpie_open_tab'), operation('kelpie_reopen_tab'),
    operation('kelpie_open_table'), operation('open_tab', 'other')])
  const page = JSON.parse(catalog.execute({ action: 'search', groupId: 'kelpie', query: 'open_tab' }).output)
  assert.deepEqual(page.operations.map((item: { id: string }) => item.id), ['kelpie_open_tab'])
})
