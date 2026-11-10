import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CAPABILITY_USE_TOOL_ID,
  DEFAULT_CATALOG_SCHEMA_BUDGET_BYTES,
  DEFAULT_CATALOG_SCHEMA_BUDGET_TOKENS,
  ToolCatalog,
  mainCatalogSchemaBudget,
  type CatalogOperation,
} from '../src/tool-catalog.js'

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
  assert.ok(loaded.schemaBytes <= DEFAULT_CATALOG_SCHEMA_BUDGET_BYTES)
  assert.equal(catalog.execute({ action: 'release', operationIds: ['read'] }).success, true)
  assert.deepEqual(catalog.snapshot().activeIds, ['send'])
  catalog.restore(['read', 'revoked'])
  assert.deepEqual(catalog.snapshot().activeIds, ['read'])
})

test('an oversized schema never enters the provider declaration or a tool result', () => {
  const catalog = new ToolCatalog([
    operation('normal'), operation('huge', {
      type: 'object', properties: { body: { type: 'string', description: 'x'.repeat(70_000) } },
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

test('grouped references keep a large guide selective, complete and non-callable', () => {
  const models = 'M'.repeat(13_000)
  const tools = 'T'.repeat(140_000)
  const catalog = new ToolCatalog([], undefined, [{ capabilityId: 'agent-design',
    capabilityLabel: 'Agent design', capabilityBrief: 'Inspect design facts.', entries: [
      { id: 'overview', summary: 'Workflow', guide: 'Propose, then create.' },
      { id: 'models', summary: 'Models', guide: models,
        groupId: 'models', groupLabel: 'Model choices' },
      { id: 'tools', summary: 'Tools', guide: tools,
        groupId: 'tools', groupLabel: 'Tool choices' },
    ] }])
  const root = catalog.execute({ action: 'open', capabilityId: 'agent-design' })
  assert.equal(root.success, true)
  assert.ok(new TextEncoder().encode(root.output).length < 3_000)
  const index = JSON.parse(root.output) as { operations: Array<{ id: string }> }
  assert.deepEqual(index.operations.map((entry) => entry.id),
    ['group:models', 'group:tools', 'overview'])
  assert.doesNotMatch(root.output, /MMMM|TTTT/)

  let cursor: number | null = 0
  let recovered = ''
  let calls = 0
  while (cursor !== null) {
    const result = catalog.execute({ action: 'open', capabilityId: 'agent-design',
      groupId: 'models', cursor })
    assert.equal(result.success, true)
    assert.ok(new TextEncoder().encode(result.output).length <= 8_000)
    const page = JSON.parse(result.output) as { operations: Array<{ guide: string }>;
      nextCursor: number | null }
    recovered += page.operations.map((entry) => entry.guide).join('')
    assert.deepEqual(catalog.execute({ action: 'open', capabilityId: 'agent-design',
      groupId: 'models', cursor }), result, 'cursor remains stable within the run')
    cursor = page.nextCursor
    calls += 1
  }
  assert.equal(recovered, models)
  assert.ok(calls < 17, 'a model read does not page through unrelated tools')
  assert.equal(catalog.execute({ action: 'open', capabilityId: 'agent-design',
    groupId: 'unknown' }).correctable, true)
  assert.equal(catalog.execute({ action: 'load', capabilityId: 'agent-design',
    groupId: 'models' }).success, false)
  assert.equal(catalog.execute({ action: 'load', operationIds: ['models'] }).success, false)
  assert.deepEqual(catalog.snapshot().activeIds, [])
})

test('mixed groups expose references but load only authorized operations', () => {
  const catalog = new ToolCatalog([grouped('read', 'inbox')], undefined, [{
    capabilityId: 'mail', capabilityLabel: 'Mail', capabilityBrief: 'Mail facts', entries: [
      { id: 'policy', summary: 'Mail policy', guide: 'Scope is the selected team.',
        groupId: 'inbox', groupLabel: 'Inbox' },
    ],
  }])
  const root = JSON.parse(catalog.execute({ action: 'open', capabilityId: 'mail' }).output) as {
    operations: Array<{ id: string }> }
  assert.deepEqual(root.operations.map((entry) => entry.id), ['group:inbox'])
  const group = JSON.parse(catalog.execute({ action: 'open', capabilityId: 'mail',
    groupId: 'inbox' }).output) as { operations: Array<{ id: string; kind: string }> }
  assert.deepEqual(group.operations.map((entry) => [entry.id, entry.kind]),
    [['policy', 'reference'], ['read', 'operation']])
  const load = catalog.execute({ action: 'load', capabilityId: 'mail', groupId: 'inbox' })
  assert.deepEqual(load.loaded, ['read'])
  assert.deepEqual(catalog.snapshot().activeIds, ['read'])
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

const grouped = (id: string, groupId: string, capabilityId = 'mail', description = `Use ${id}.`): CatalogOperation => ({
  ...operation(id), capabilityId, groupId, groupLabel: groupId,
  descriptor: { toolName: id, description, inputSchema: { type: 'object' } },
})

test('load with a groupId and no operationIds loads that whole group', () => {
  const catalog = new ToolCatalog([
    grouped('read', 'inbox'), grouped('search', 'inbox'), grouped('send', 'outbox'),
    grouped('files_read', 'inbox', 'files'),
  ])
  const loaded = catalog.execute({ action: 'load', capabilityId: 'mail', groupId: 'inbox' })
  assert.equal(loaded.success, true)
  assert.deepEqual(JSON.parse(loaded.output).loaded, ['read', 'search'])
  assert.deepEqual(loaded.loaded, ['read', 'search'], 'the caller learns what entered the context')
  assert.deepEqual(catalog.snapshot().activeIds, ['read', 'search'],
    'the named capability bounds the group; another capability\'s same group id stays out')

  const everywhere = new ToolCatalog([grouped('read', 'inbox'), grouped('files_read', 'inbox', 'files')])
  assert.equal(everywhere.execute({ action: 'load', groupId: 'inbox' }).success, true)
  assert.deepEqual(everywhere.snapshot().activeIds, ['files_read', 'read'])

  const unknown = catalog.execute({ action: 'load', capabilityId: 'mail', groupId: 'archive' })
  assert.equal(unknown.success, false)
  assert.equal(unknown.correctable, true)
  assert.equal(unknown.selectionError?.reason, 'unknown_id')
  assert.deepEqual(unknown.selectionError?.recovery, [{ action: 'open', capabilityId: 'mail' }])

  const explicit = new ToolCatalog([grouped('read', 'inbox'), grouped('send', 'outbox')])
  explicit.execute({ action: 'load', groupId: 'inbox', operationIds: ['send'] })
  assert.deepEqual(explicit.snapshot().activeIds, ['send'], 'named operations win over the group')
})

test('a group over the schema budget is refused like any selection, its operations the choices', () => {
  // Each operation fits the default budget alone; the three together do not.
  const heavy = 'x'.repeat(22_000)
  const catalog = new ToolCatalog([
    grouped('read', 'inbox', 'mail', heavy), grouped('search', 'inbox', 'mail', heavy),
    grouped('thread', 'inbox', 'mail', heavy), grouped('send', 'outbox'),
  ])
  const before = catalog.snapshot()
  const refusal = catalog.execute({ action: 'load', capabilityId: 'mail', groupId: 'inbox' })
  assert.equal(refusal.success, false)
  assert.equal(refusal.loaded, undefined)
  const answer = JSON.parse(refusal.output) as { reason: string; choices: Array<{ id: string }> }
  assert.equal(answer.reason, 'schema_budget')
  assert.deepEqual(answer.choices.map((choice) => choice.id), ['read', 'search', 'thread'])
  assert.deepEqual(catalog.snapshot(), before, 'nothing is loaded by a refused group')
  assert.equal(catalog.execute({ action: 'load', operationIds: ['read'] }).success, true,
    'the model picks from the choices')
})

test('load with neither operationIds nor a groupId says what to name', () => {
  const catalog = new ToolCatalog([grouped('read', 'inbox')])
  const calls = [{ action: 'load' }, { action: 'load', operationIds: [] }, { action: 'load', capabilityId: 'mail' }]
  for (const args of calls) {
    const result = catalog.execute(args)
    assert.equal(result.success, false)
    assert.equal(result.output, 'Name what to load: operationIds from a capability guide, '
      + 'or a groupId to load that whole group.')
  }
  assert.deepEqual(catalog.snapshot().activeIds, [])
})

test('progress lines read a capability\'s label and an operation\'s capability from the catalog', () => {
  const catalog = new ToolCatalog([grouped('read', 'inbox')], undefined, [{ capabilityId: 'design',
    capabilityLabel: 'Design', capabilityBrief: 'Inspect design choices.', entries: [] }])
  assert.equal(catalog.capabilityLabel('mail'), 'Mail')
  assert.equal(catalog.capabilityLabel('design'), 'Design')
  assert.equal(catalog.capabilityLabel('unknown'), null)
  assert.equal(catalog.operationCapabilityId('read'), 'mail')
  assert.equal(catalog.operationCapabilityId('unknown'), null)
})


test('catalogue selection refusals stay correctable without changing authority', () => {
  const catalog = new ToolCatalog([operation('read'), operation('huge', {
    type: 'object', properties: { body: { description: 'x'.repeat(70_000) } },
  })])
  const before = catalog.snapshot()
  const calls = [
    { action: 'load', capabilityId: 'mail' },
    { action: 'open', capabilityId: 'missing' },
    { action: 'open', capabilityId: 'mail', groupId: 'missing' },
    { action: 'load', groupId: 'missing' },
    { action: 'load', operationIds: ['missing'] },
    { action: 'load', operationIds: Array.from({ length: 21 }, () => 'read') },
    { action: 'load', operationIds: ['huge'] },
    { action: 'invalid' },
  ]
  for (const args of calls) {
    const result = catalog.execute(args)
    assert.equal(result.success, false)
    assert.equal(result.correctable, true)
    assert.deepEqual(catalog.snapshot(), before, 'a refusal grants no operation')
  }
  assert.equal(catalog.execute({ action: 'load', operationIds: ['read'] }).success, true)
})

test('the capability-worker door is always active beside the gateway in a catalog that holds it', () => {
  const door = { ...operation(CAPABILITY_USE_TOOL_ID), capabilityId: 'agents', capabilityLabel: 'Agents',
    capabilityBrief: 'Hand work to workers.' }
  const big = (id: string) => ({ ...grouped(id, 'crm'),
    descriptor: { toolName: id, description: `Use ${id}.`, inputSchema: { type: 'object',
      properties: { body: { type: 'string', description: 'x'.repeat(7_000) } } } } })
  const members = [door, ...Array.from({ length: 10 }, (_, index) => big(`crm_${index}`))]
  const catalog = new ToolCatalog(members)
  const initial = catalog.snapshot()
  assert.deepEqual(initial.descriptors.map((item) => item.toolName), ['tool_catalog', CAPABILITY_USE_TOOL_ID])
  assert.match(initial.descriptors[0]!.description, /call capability_use with its capabilityId and groupId/)
  assert.deepEqual(JSON.parse(catalog.execute({ action: 'release', operationIds: [CAPABILITY_USE_TOOL_ID] }).output)
    .released, [])
  catalog.restore([])
  assert.deepEqual(catalog.snapshot().activeIds, [CAPABILITY_USE_TOOL_ID], 'a resume keeps the door')
  const index = JSON.parse(catalog.execute({ action: 'open', capabilityId: 'mail' }).output) as {
    operations: Array<{ guide: string }> }
  assert.match(index.operations[0]!.guide, /hand the task to capability_use with this capabilityId and groupId/)
  const refusal = catalog.execute({ action: 'load', capabilityId: 'mail', groupId: 'crm' })
  assert.equal(refusal.success, false)
  assert.match(JSON.parse(refusal.output).advice, /hand the work to capability_use/)

  // A catalog without the door — every inline and task worker's — never mentions it.
  const worker = new ToolCatalog(members.slice(1))
  assert.deepEqual(worker.snapshot().activeIds, [])
  assert.doesNotMatch(worker.snapshot().descriptors[0]!.description, /capability_use/)
  assert.doesNotMatch(worker.execute({ action: 'open', capabilityId: 'mail' }).output, /capability_use/)
  catalog.dropOperations([CAPABILITY_USE_TOOL_ID])
  assert.deepEqual(catalog.snapshot().descriptors, worker.snapshot().descriptors)
})

test('the main budget holds a whole task set on a large window and keeps 6k tokens on a small one', () => {
  assert.equal(DEFAULT_CATALOG_SCHEMA_BUDGET_BYTES, 64_000)
  assert.equal(DEFAULT_CATALOG_SCHEMA_BUDGET_TOKENS, 16_000)
  assert.deepEqual(mainCatalogSchemaBudget(200_000), { bytes: 64_000, tokens: 16_000 })
  assert.deepEqual(mainCatalogSchemaBudget(32_768), { bytes: 32_768, tokens: 8_192 })
  assert.deepEqual(mainCatalogSchemaBudget(8_192), { bytes: 24_000, tokens: 6_000 })
  // An 8.5k-token selection, refused under the former 6k ceiling, now loads in one call.
  const wide = new ToolCatalog(['a', 'b', 'c', 'd'].map((id) => operation(id, {
    type: 'object', properties: { body: { type: 'string', description: 'x'.repeat(8_500) } } })))
  assert.equal(wide.execute({ action: 'load', operationIds: ['a', 'b', 'c', 'd'] }).success, true)
  const small = mainCatalogSchemaBudget(8_192)
  const narrow = new ToolCatalog(['a', 'b', 'c', 'd'].map((id) => operation(id, {
    type: 'object', properties: { body: { type: 'string', description: 'x'.repeat(8_500) } } })),
  small.bytes, [], small.tokens)
  const refusal = narrow.execute({ action: 'load', operationIds: ['a', 'b', 'c', 'd'] })
  assert.equal(refusal.success, false)
  assert.equal(JSON.parse(refusal.output).reason, 'schema_budget')
})
