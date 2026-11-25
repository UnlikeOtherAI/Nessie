import assert from 'node:assert/strict'
import { BUILTIN_TOOL_DEFINITIONS, ToolCatalog } from '../../../../packages/runtime/dist/index.js'
import { builtinCatalogOperations } from '../../../../worker/dist/run/tool-catalog-adapter.js'
import variants from './variants.cjs'

const builtins = builtinCatalogOperations(BUILTIN_TOOL_DEFINITIONS)

function check(operations, expected) {
  const catalog = new ToolCatalog(operations)
  const initial = catalog.snapshot()
  const words = variants.searchWords(id => catalog.hasOperation(id))
  assert.deepEqual(words, expected)
  assert.deepEqual(catalog.snapshot(), initial)
}

for (const [allowed, expected] of [
  [['kb_search', 'kb_page_read', 'skills_list'], ['documents', 'skills']],
  [['list_scheduled_tasks', 'schedule_task'], ['schedules']],
  [[], []],
]) {
  check(builtins.filter(operation => allowed.includes(operation.descriptor.toolName)), expected)
}

const reader = builtins.find(operation => operation.descriptor.toolName === 'kb_search')
assert.ok(reader)
const unmapped = Array.from({ length: 10_000 }, (_, index) => ({
  ...reader,
  descriptor: { ...reader.descriptor, toolName: 'fixture_lookup_' + index },
}))
check([...unmapped, reader], ['documents'])
console.log('All scope checks passed and the declared tools stayed unchanged.')
