import assert from 'node:assert/strict'
import { decodeProviderToolArguments } from '@nessie/schemas'
import test from 'node:test'
import { ToolCatalog } from '@nessie/runtime'
import { createCatalogDispatch } from './catalog-dispatch.js'
import { isClaimedPreparedCall } from './prepared-card-call.js'
import type { ToolActorContext } from './tool-authorization.js'

const operation = {
  capabilityId: 'example', capabilityLabel: 'Example', capabilityBrief: 'Example actions.',
  summary: 'Change the example.',
  descriptor: { toolName: 'example_change', description: 'Change the example.',
    inputSchema: { type: 'object', properties: { value: { type: 'string' } } } },
}

const diagnosticsHarness = () => {
  const catalog = new ToolCatalog([operation])
  let authorized = 0
  let executed = 0
  const dispatch = createCatalogDispatch({
    authorize: async (_name, args) => {
      authorized += 1
      return { decision: 'allow' as const, executionArgs: args, toolActorContext: {} as ToolActorContext }
    },
    catalog,
    canonical: (name, args) => ({ name, args }),
    dispatchArgs: (_name, args) => args,
    executeAuthorized: async () => {
      executed += 1
      return { inputSummary: '', output: 'changed', success: true }
    },
    normalizeToolName: (name) => name,
  })
  return { catalog, dispatch, counts: () => ({ authorized, executed }) }
}

test('missing operations get the same correctable catalogue diagnostic on both dispatch paths', async () => {
  const { dispatch, counts } = diagnosticsHarness()
  const direct = await dispatch.executeTool('not_offered', {}, 'direct-call')
  const prepared = await dispatch.prepareTool('not_offered', {}, 'prepared-call')
  assert.equal(prepared.kind, 'execute')
  const deferred = prepared.kind === 'execute' ? await prepared.execute() : null

  for (const failure of [direct, deferred]) {
    assert.equal(failure?.success, false)
    assert.ok(failure && 'correctable' in failure && failure.correctable)
    assert.match(failure?.output ?? '', /requested operation is not in the active capability catalog/)
    assert.match(failure?.output ?? '', /tool_catalog/)
    assert.match(failure?.output ?? '', /does not indicate.*connection or credentials are missing/)
  }
  assert.deepEqual(counts(), { authorized: 0, executed: 0 })
})

test('unloaded operations get the same load-and-wait diagnostic without reordering or authorizing', async () => {
  const { dispatch, counts } = diagnosticsHarness()
  const direct = await dispatch.executeTool('example_change', {}, 'direct-call')
  const prepared = await dispatch.prepareTool('example_change', {}, 'prepared-call')
  assert.equal(prepared.kind, 'execute')
  const deferred = prepared.kind === 'execute' ? await prepared.execute() : null

  for (const failure of [direct, deferred]) {
    assert.equal(failure?.success, false)
    assert.ok(failure && 'correctable' in failure && failure.correctable)
    assert.match(failure?.output ?? '', /available but not loaded/)
    assert.match(failure?.output ?? '', /action "load"/)
    assert.match(failure?.output ?? '', /operationIds \["example_change"\]/)
    assert.match(failure?.output ?? '', /wait for a successful load/)
    assert.match(failure?.output ?? '', /new tool-call batch/)
    assert.match(failure?.output ?? '', /already prepared batch are not reordered/)
    assert.match(failure?.output ?? '', /does not indicate missing authorization or credentials/)
  }
  assert.deepEqual(counts(), { authorized: 0, executed: 0 })
})

test('a guessed prepared prefix cannot bypass catalog activation; the claimed call can', async () => {
  const catalog = new ToolCatalog([{
    capabilityId: 'example', capabilityLabel: 'Example', capabilityBrief: 'Example actions.',
    summary: 'Change the example.',
    descriptor: { toolName: 'example_change', description: 'Change the example.',
      inputSchema: { type: 'object', properties: { value: { type: 'string' } } } },
  }])
  let authorized = 0
  let executed = 0
  const claimed = { cardId: 'card-1', call: {
    toolCallId: 'prepared_claimed', toolName: 'example_change',
    arguments: { value: 'reviewed', nested: { first: 1, second: 2 } },
  } }
  const dispatch = createCatalogDispatch({
    authorize: async (_name, args) => {
      authorized += 1
      return { decision: 'allow' as const, executionArgs: args, toolActorContext: {} as ToolActorContext }
    },
    catalog,
    canonical: (name, args) => ({ name, args }),
    dispatchArgs: (_name, args) => args,
    executeAuthorized: async () => {
      executed += 1
      return { inputSummary: '', output: 'changed', success: true }
    },
    normalizeToolName: (name) => name,
    isPreparedCall: (name, args, callId) => isClaimedPreparedCall(claimed, name, args, callId),
  })

  const args = { nested: { second: 2, first: 1 }, value: 'reviewed' }
  const guessed = await dispatch.prepareTool('example_change', args, 'prepared_guessed')
  assert.equal(guessed.kind, 'execute')
  if (guessed.kind === 'execute') assert.equal((await guessed.execute()).success, false)
  assert.equal(authorized, 0)
  assert.equal(executed, 0)

  const prepared = await dispatch.prepareTool('example_change', args, 'prepared_claimed')
  assert.equal(prepared.kind, 'execute')
  if (prepared.kind === 'execute') assert.equal((await prepared.execute()).success, true)
  assert.equal(executed, 1)
  assert.equal(authorized, 2)
})

test('a local host\'s relayed malformed arguments are answered as a correctable result, unauthorized and unexecuted', async () => {
  const { catalog, dispatch, counts } = diagnosticsHarness()
  catalog.execute({ action: 'load', operationIds: ['example_change'] })
  const failure = await dispatch.executeTool('example_change', { _malformedArguments: '{"value": 1,,}' }, 'direct-call')
  assert.equal(failure.success, false)
  assert.ok('correctable' in failure && failure.correctable)
  assert.match(failure.output, /were not a JSON object/)
  assert.match(failure.output, /input schema/)
  assert.deepEqual(counts(), { authorized: 0, executed: 0 })
  const ok = await dispatch.executeTool('example_change', { value: 'x' }, 'direct-call-2')
  assert.equal(ok.success, true)
})

test('valid non-object Responses arguments use the same corrective tool gate without executing a tool', async () => {
  const { catalog, dispatch, counts } = diagnosticsHarness()
  catalog.execute({ action: 'load', operationIds: ['example_change'] })
  for (const raw of ['[1]', 'null', '1', '"string"']) {
    const failure = await dispatch.executeTool('example_change', decodeProviderToolArguments(raw), 'call')
    assert.equal(failure.success, false)
    assert.ok('correctable' in failure && failure.correctable)
    assert.match(failure.output, /were not a JSON object/)
  }
  assert.deepEqual(counts(), { authorized: 0, executed: 0 })
})
