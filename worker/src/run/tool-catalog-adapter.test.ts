import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, ToolCatalog } from '@nessie/runtime'

import { builtinCatalogOperations, createRunToolCatalog, launchedExecutorOperationIds,
  restoreRunCatalog } from './tool-catalog-adapter.js'
import { estimateToolSchemaTokens } from './context-management.js'
import { hasDocumentComposeTool } from './execute/run-inference.js'
import { buildMemoryContext } from './execute/memory.js'

test('an injected procedure index loads only an already authorized reader', () => {
  const input = { builtins: BUILTIN_TOOL_DEFINITIONS, executorDescriptors: [],
    mcpToolset: { entries: [] } as never }
  assert.equal(createRunToolCatalog(input).isActive('memory_read'), false)
  const loaded = createRunToolCatalog({ ...input, hasProcedureIndex: true })
  assert.equal(loaded.isActive('memory_read'), true)
  assert.equal(loaded.isActive('memory_save'), false)
  assert.equal(loaded.isActive('memory_search'), true)
  const withheld = createRunToolCatalog({ ...input, hasProcedureIndex: true,
    builtins: input.builtins.filter(tool => tool.id !== 'memory_read') })
  assert.equal(withheld.hasOperation('memory_read'), false)
  assert.equal(withheld.isActive('memory_read'), false)
  const selected = createRunToolCatalog({ ...input, hasProcedureIndex: true,
    selectedOperationIds: new Set(['memory_search']) })
  assert.equal(selected.hasOperation('memory_read'), false)
})

test('a run can search on its first turn without an index, while withheld and unselected search stays unavailable', () => {
  const input = { builtins: BUILTIN_TOOL_DEFINITIONS, executorDescriptors: [],
    mcpToolset: { entries: [] } as never }
  const catalog = createRunToolCatalog(input)
  assert.equal(catalog.isActive('memory_search'), true)
  assert.equal(catalog.isActive('memory_read'), false, 'reading still needs an index or deliberate loading')
  assert.equal(catalog.isActive('memory_save'), false, 'recall does not preload writes')
  assert.ok(catalog.snapshot().descriptors.some(tool => tool.toolName === 'memory_search'))
  const withheld = createRunToolCatalog({ ...input,
    builtins: input.builtins.filter(tool => tool.id !== 'memory_search') })
  assert.equal(withheld.hasOperation('memory_search'), false)
  assert.equal(withheld.isActive('memory_search'), false)
  const selected = createRunToolCatalog({ ...input, selectedOperationIds: new Set(['web_search']) })
  assert.equal(selected.hasOperation('memory_search'), false)
  assert.equal(selected.isActive('memory_search'), false)
})

test('every builtin has one complete capability membership and guide', () => {
  const operations = builtinCatalogOperations(BUILTIN_TOOL_DEFINITIONS)
  assert.equal(operations.length, BUILTIN_TOOL_DEFINITIONS.length - 3)
  assert.deepEqual(
    new Set(operations.map((operation) => operation.descriptor.toolName)).size,
    BUILTIN_TOOL_DEFINITIONS.length - 3,
  )
  for (const operation of operations) {
    assert.ok(operation.capabilityId)
    assert.ok(operation.capabilityLabel)
    assert.ok(operation.capabilityBrief)
    assert.ok(operation.summary)
    assert.ok(operation.descriptor.description)
  }
  const catalog = createRunToolCatalog({ builtins: BUILTIN_TOOL_DEFINITIONS,
    mcpToolset: { entries: [] } as never, executorDescriptors: [] })
  const initial = catalog.snapshot()
  assert.ok(initial.schemaBytes < 24_000)
  assert.ok(initial.schemaTokens < estimateToolSchemaTokens(
    operations.map((operation) => operation.descriptor)) / 3)
  assert.equal(initial.schemaTokens, estimateToolSchemaTokens(initial.descriptors))
  for (const [capabilityId, expected] of [
    ['browser', 'browser_control'], ['email-calendar', 'mailbox_search'],
  ] as const) {
    let cursor: number | null = 0
    let found = false
    while (cursor !== null) {
      const guide = catalog.execute({ action: 'open', capabilityId, cursor })
      assert.equal(guide.success, true)
      assert.ok(!guide.output.includes('inputSchema'))
      const page = JSON.parse(guide.output) as { operations: Array<{ id: string }>;
        nextCursor: number | null }
      found ||= page.operations.some((entry) => entry.id === expected)
      cursor = page.nextCursor
    }
    assert.equal(found, true)
  }
  for (const capabilityId of new Set(operations.map((operation) => operation.capabilityId).filter((id) => id !== 'web'))) {
    let cursor: number | null = 0
    let hasGuide = false
    while (cursor !== null) {
      const guide = catalog.execute({ action: 'open', capabilityId, cursor })
      assert.equal(guide.success, true)
      const page = JSON.parse(guide.output) as { operations: Array<{ id: string }>;
        nextCursor: number | null }
      hasGuide ||= page.operations.some((item) => item.id === `guide:${capabilityId}`)
      cursor = page.nextCursor
    }
    assert.ok(hasGuide, capabilityId)
  }
  const compose = operations.find((operation) => operation.descriptor.toolName === 'kb_document_compose')
  if (compose) {
    assert.equal(hasDocumentComposeTool(initial.descriptors), false)
    assert.equal(catalog.execute({ action: 'load', operationIds: [compose.descriptor.toolName] }).success, true)
    assert.equal(hasDocumentComposeTool(catalog.snapshot().descriptors), true)
  }
})

test('common browser control, account-connected Kelpie tools and product extras fit the catalogue budget', () => {
  const browser = BUILTIN_TOOL_DEFINITIONS.filter((item) => item.category === 'browser')
  const operations = builtinCatalogOperations(browser)
  const names = operations.map((item) => item.descriptor.toolName)
  assert.ok(names.includes('browser_control'))
  const accountNames = names.filter((name) => name.startsWith('kelpie_'))
  assert.deepEqual(accountNames.sort(), ['kelpie_browser', 'kelpie_browsers', 'kelpie_collect', 'kelpie_job'])
  for (const legacy of ['browser_act', 'browser_observe', 'browser_tabs']) assert.ok(!names.includes(legacy))
  const catalog = new ToolCatalog(operations)
  const loaded = catalog.execute({ action: 'load', operationIds: names })
  assert.equal(loaded.success, true, loaded.output)
  assert.ok(catalog.snapshot().schemaBytes <= 24_000)
  assert.ok(catalog.snapshot().schemaTokens <= 6_000)
  const before = browser.filter((tool) => tool.id !== 'browser_control').map((tool) => ({
    toolName: tool.id, description: tool.description, inputSchema: tool.parameters,
  }))
  const after = operations.map((item) => item.descriptor)
  const account = after.filter((item) => item.toolName.startsWith('kelpie_'))
  console.log('Combined browser and account-connected catalogue measurements:', JSON.stringify({
    compatibilityOperations: before.length, commonOperations: after.length,
    accountOperations: account.length,
    compatibilityBytes: Buffer.byteLength(JSON.stringify(before)),
    commonBytes: Buffer.byteLength(JSON.stringify(after)),
    accountDescriptorBytes: Buffer.byteLength(JSON.stringify(account)),
    loadedBytes: catalog.snapshot().schemaBytes, loadedEstimatedTokens: catalog.snapshot().schemaTokens,
  }))
})

test('connected-app capability opens a service index before its operation group', () => {
  const catalog = createRunToolCatalog({ builtins: [], executorDescriptors: [],
    mcpToolset: { entries: [{ exposedName: 'mcp:example:read', originalToolName: 'read',
      title: 'read', connectorLabel: 'Example', description: 'Read an example', inputSchema: { type: 'object' },
      scopeType: 'organization', scopeId: 'org-1', instanceId: 'instance-1' }] } as never })
  const index = JSON.parse(catalog.execute({ action: 'open',
    capabilityId: 'connected-apps' }).output) as { operations: Array<{ id: string }> }
  assert.deepEqual(index.operations.map((item) => item.id), ['group:instance-1'])
  const group = JSON.parse(catalog.execute({ action: 'open', capabilityId: 'connected-apps',
    groupId: 'instance-1' }).output) as { operations: Array<{ id: string }> }
  assert.deepEqual(group.operations.map((item) => item.id), ['mcp:example:read'])
})

test('a read-only Designer can page its reference without acquiring design verbs', () => {
  const catalog = createRunToolCatalog({ builtins: [], executorDescriptors: [],
    mcpToolset: { entries: [] } as never,
    additionalGuides: [{ capabilityId: 'agent-design', capabilityLabel: 'Agent design reference',
      capabilityBrief: 'Inspect agent design choices.',
      entries: [{ id: 'reference', summary: 'Design guide', guide: 'x'.repeat(18_000) }] }],
  })
  assert.deepEqual(catalog.snapshot().descriptors.map((item) => item.toolName), ['tool_catalog'])
  let cursor: number | null = 0
  let recovered = ''
  while (cursor !== null) {
    const result = catalog.execute({ action: 'open', capabilityId: 'agent-design', cursor })
    assert.equal(result.success, true)
    assert.ok(new TextEncoder().encode(result.output).length <= 8_000)
    const page = JSON.parse(result.output) as { operations: Array<{ guide: string }>;
      nextCursor: number | null }
    recovered += page.operations.map((item) => item.guide).join('')
    cursor = page.nextCursor
  }
  assert.equal(recovered, 'x'.repeat(18_000))
})

test('a temporary context selects across builtin, connector and local operations', () => {
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.id === 'web_search'),
    mcpToolset: { entries: [{ exposedName: 'mcp:example:read', originalToolName: 'read',
      title: 'read', connectorLabel: 'Example', description: 'Read an example', inputSchema: { type: 'object' },
      scopeType: 'organization', scopeId: 'org-1' }] } as never,
    executorDescriptors: [{ toolName: 'executor_browser_open', description: 'Open local browser',
      inputSchema: { type: 'object' } }],
    selectedOperationIds: new Set(['mcp:example:read']),
  })
  assert.deepEqual(catalog.execute({ action: 'list' }).success, true)
  assert.equal(catalog.hasOperation('mcp:example:read'), true)
  assert.equal(catalog.hasOperation('web_search'), false)
  assert.equal(catalog.hasOperation('executor_browser_open'), false)
})

test('resume restores checkpoint selection independent of tool-result object order', () => {
  const operation = builtinCatalogOperations(BUILTIN_TOOL_DEFINITIONS)
    .find((item) => item.descriptor.toolName === 'web_search')!
  const catalog = new ToolCatalog([operation])
  restoreRunCatalog(catalog, { activeToolIds: ['web_search', 'revoked_tool'],
    activeCatalogRevision: catalog.snapshot().revision, toolResults: {
      release: { toolName: 'tool_catalog', success: true, inputSummary: '',
        output: JSON.stringify({ activeIds: [], revision: catalog.snapshot().revision }) },
      load: { toolName: 'tool_catalog', success: true, inputSummary: '',
        output: JSON.stringify({ activeIds: ['web_search'], revision: catalog.snapshot().revision }) },
  } } as never)
  assert.deepEqual(catalog.snapshot().activeIds, ['web_search'])
  const changed = new ToolCatalog([{ ...operation,
    descriptor: { ...operation.descriptor, description: 'Changed schema and meaning.' } }])
  restoreRunCatalog(changed, { activeToolIds: ['web_search'],
    activeCatalogRevision: catalog.snapshot().revision, toolResults: {} } as never)
  assert.deepEqual(changed.snapshot().activeIds, [])

  // With per-operation fingerprints, an unrelated catalog change preserves
  // unchanged active tools while still dropping any tool whose own schema changed.
  const other = builtinCatalogOperations(BUILTIN_TOOL_DEFINITIONS)
    .find((item) => item.descriptor.toolName === 'kb_page_read')!
  const beforeDeploy = new ToolCatalog([operation, other])
  beforeDeploy.execute({ action: 'load', operationIds: ['web_search', 'kb_page_read'] })
  const saved = beforeDeploy.snapshot()
  const afterDeploy = new ToolCatalog([
    { ...operation, descriptor: { ...operation.descriptor, description: 'Updated search behavior.' } },
    other,
  ])
  restoreRunCatalog(afterDeploy, {
    activeToolIds: saved.activeIds,
    activeCatalogRevision: saved.revision,
    activeToolFingerprints: saved.activeFingerprints,
    toolResults: {},
  } as never)
  assert.deepEqual(afterDeploy.snapshot().activeIds, ['kb_page_read'])
})

test('tool_catalog discovers task Checklist and loads its exact create schema', () => {
  const tools = BUILTIN_TOOL_DEFINITIONS.filter((tool) =>
    ['ticket_read', 'ticket_checklist_read', 'ticket_checklist_apply', 'ticket_checklist_step_update'].includes(tool.id))
  const catalog = createRunToolCatalog({ builtins: tools, executorDescriptors: [],
    mcpToolset: { entries: [] } as never })
  const opened = catalog.execute({ action: 'open', capabilityId: 'projects' })
  assert.equal(opened.success, true)
  assert.match(opened.output, /Checklist/)
  assert.equal(catalog.execute({ action: 'load', operationIds: ['ticket_checklist_apply'] }).success, true)
  const create = catalog.snapshot().descriptors.find((entry) => entry.toolName === 'ticket_checklist_apply')
  assert.ok(create)
  assert.match(JSON.stringify(create.inputSchema), /title/)
  assert.doesNotMatch(JSON.stringify(create.inputSchema), /templateId/)
})

test('tool_catalog opens and loads the distinct conversation reminder controls', () => {
  const ids = ['check_back_in', 'list_check_back_ins', 'cancel_check_back_in']
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => ids.includes(tool.id)),
    executorDescriptors: [], mcpToolset: { entries: [] } as never,
  })
  const opened = catalog.execute({ action: 'open', capabilityId: 'scheduling' })
  assert.equal(opened.success, true)
  const guide = JSON.parse(opened.output) as { operations: Array<{ id: string }> }
  assert.deepEqual(guide.operations.map((entry) => entry.id).filter((id) => ids.includes(id)).sort(), ids.sort())
  assert.equal(catalog.snapshot().activeIds.includes('cancel_check_back_in'), false)
  assert.equal(catalog.execute({ action: 'load', operationIds: ['list_check_back_ins', 'cancel_check_back_in'] }).success, true)
  assert.deepEqual(catalog.snapshot().activeIds.filter((id) => ids.includes(id)).sort(),
    ['list_check_back_ins', 'cancel_check_back_in'].sort())
})

test('the machine operations a person launched a run with are loaded before the first model call', () => {
  const descriptors = [
    { toolName: 'executor_file_read', description: 'Read a bounded file.', inputSchema: { type: 'object' } },
    { toolName: 'executor_mcp_tools', description: 'List program tools.', inputSchema: { type: 'object' } },
    { toolName: 'executor_mcp_call', description: 'Call a program tool.', inputSchema: { type: 'object' } },
  ]
  const catalog = createRunToolCatalog({
    builtins: [], mcpToolset: { dispatch: async () => ({ inputSummary: '', output: '', success: false }),
      entries: [], handledNames: new Set(), timeoutErrorFor: () => null } as never,
    executorDescriptors: descriptors,
  })
  // The local-apps pair is never a catalog operation; the launched file tool is, and is not yet active.
  assert.deepEqual(launchedExecutorOperationIds(catalog, descriptors), ['executor_file_read'])
  assert.ok(catalog.execute({ action: 'load', operationIds: launchedExecutorOperationIds(catalog, descriptors) }).success)
  assert.deepEqual(launchedExecutorOperationIds(catalog, descriptors), [])
  assert.ok(catalog.snapshot().descriptors.some((descriptor) => descriptor.toolName === 'executor_file_read'))
})

test('namespace recovery uses the run projection after operation and capability policy filters', () => {
  const entry = (name: string) => ({ exposedName: name, originalToolName: name, title: name,
    connectorLabel: 'Example', description: `Use ${name}`, inputSchema: { type: 'object' },
    scopeType: 'organization', scopeId: 'org-1', instanceId: 'instance-1' })
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.id === 'web_search'),
    executorDescriptors: [{ toolName: 'executor_file_read', description: 'Read local file',
      inputSchema: { type: 'object' } }],
    mcpToolset: { entries: [entry('allowed_read'), entry('denied_read')] } as never,
    additionalGuides: [{ capabilityId: 'agent-design', capabilityLabel: 'Design', capabilityBrief: 'Design facts.',
      entries: [{ id: 'excluded-reference', summary: 'Excluded guide', guide: 'Excluded content' }] }],
    selectedOperationIds: new Set(['allowed_read']), capabilityIds: new Set(['connected-apps']),
  })
  const before = catalog.snapshot()
  const known = catalog.execute({ action: 'open', capabilityId: 'connected-apps', groupId: 'allowed_read' })
  assert.deepEqual(known.selectionError?.matches.map((item) => item.id), ['allowed_read'])
  for (const id of ['denied_read', 'web_search', 'executor_file_read', 'excluded-reference']) {
    const result = catalog.execute({ action: 'load', operationIds: [id] })
    assert.equal(result.success, false)
    assert.deepEqual(result.selectionError?.matches, [])
    assert.deepEqual(result.selectionError?.availableChildren.map((item) => item.id), ['connected-apps'])
  }
  assert.deepEqual(catalog.snapshot(), before)
})


test('explicit saved procedures retain all slots and offer an authorized body reader across resume', () => {
  const memories = Array.from({ length: 5 }, (_, i) => ({
    id: `saved-procedure-${i}`, similarity: 1, memoryType: 'procedural',
    metadata: { memory_origin: 'agent_memory_save' },
    content: `Procedure for task ${i}: ${'A long workflow. '.repeat(60)}Stop after the bounded search.`,
  }))
  const rendered = buildMemoryContext({ memories })
  assert.equal(rendered.hasProcedureIndex, true)
  assert.match(rendered.text!, /Saved procedure \(opening only, unverified\): /)
  for (const memory of memories) assert.ok(rendered.text!.includes(`[memory ${memory.id}]`))
  assert.ok(!rendered.text!.includes('Stop after the bounded search.'), 'the index does not claim to be the full workflow')
  const input = { builtins: BUILTIN_TOOL_DEFINITIONS, executorDescriptors: [],
    mcpToolset: { entries: [] } as never, hasProcedureIndex: rendered.hasProcedureIndex }
  const catalog = createRunToolCatalog(input)
  assert.equal(catalog.isActive('memory_read'), true)
  const snapshot = catalog.snapshot()
  restoreRunCatalog(catalog, { activeCatalogRevision: snapshot.revision,
    activeToolIds: snapshot.activeIds.filter(id => id !== 'memory_read') } as never)
  assert.equal(catalog.isActive('memory_read'), true)
  assert.equal(createRunToolCatalog({ ...input,
    selectedOperationIds: new Set(['memory_search']) }).hasOperation('memory_read'), false)
})

test('a run catalog sizes its schema room from the model\'s real window and fits a load to it', () => {
  const executorDescriptors = ['desk_read', 'desk_write', 'desk_list'].map((toolName) => ({
    toolName, description: `${toolName} ${'x'.repeat(10_000)}`, inputSchema: { type: 'object' },
  }))
  const input = { builtins: [], executorDescriptors, mcpToolset: { entries: [] } as never }
  const ids = executorDescriptors.map((descriptor) => descriptor.toolName)
  // About 7.5k estimated tokens: a quarter of a 200k window holds them all.
  const wide = createRunToolCatalog({ ...input, model: 'claude-opus', contextWindowTokens: null })
  assert.equal(wide.execute({ action: 'load', operationIds: ids }).success, true)
  // A 24k window's 6k-token room holds two; the third is named, not refused.
  const middle = createRunToolCatalog({ ...input, contextWindowTokens: 24_000 })
  const partial = middle.execute({ action: 'load', operationIds: ids })
  assert.deepEqual([partial.success, partial.loaded, JSON.parse(partial.output).notLoaded],
    [true, ['desk_read', 'desk_write'], ['desk_list']])
  // Only a schema larger than the whole room of a tiny window is left out: the real window is the limit.
  const tiny = createRunToolCatalog({ ...input, contextWindowTokens: 8_192 })
  const tooLarge = tiny.execute({ action: 'load', operationIds: ids })
  assert.equal(tooLarge.success, false)
  assert.deepEqual((({ reason, roomTokens }) => ({ reason, roomTokens }))(JSON.parse(tooLarge.output)),
    { reason: 'schema_too_large', roomTokens: 2_048 })
})
