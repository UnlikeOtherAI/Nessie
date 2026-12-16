import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolCatalog, type InferenceResult } from '@nessie/runtime'
import { setTimeout as delay } from 'node:timers/promises'
import { runAgenticLoop } from './agentic-loop.js'
import type { ExecutorMcpTool } from '@nessie/schemas'

import { computerCatalogArguments, createLocalProgramRun, inspectLocalProgram, isLocalProgramInspection,
  localProgramOperation, localProgramServers, localProgramTimingName } from './local-program-catalog.js'
import { executorCatalogOperations } from './tool-catalog-adapter.js'
import type { LoopResumeState } from './loop-resume.js'
import { RunInterruption } from './execute/run-control.js'
import { executorToolTimeouts } from './executor-command-timing.js'
import type { ExecutorToolset } from './executor-toolset.js'
import { truncateToolResult } from './tool-util.js'

const source = { server: 'kelpie', executorId: 'machine-1' }
const tool = (schema: Record<string, unknown>): ExecutorMcpTool => ({
  name: 'read_page', description: 'Read the current browser page.', inputSchema: schema,
})
const schema = { type: 'object', properties: { tab: { type: 'string' } }, required: ['tab'] }
const fixture = (tools: readonly ExecutorMcpTool[]): ExecutorToolset => ({
  codingSessions: null,
  descriptors: [{ toolName: 'executor_mcp_call', description: 'Local program transport',
    inputSchema: { type: 'object', properties: { server: { enum: ['kelpie'] } } } }],
  dispatch: async () => ({ inputSummary: '', output: '', success: true }),
  finishCatalogRead: async () => undefined,
  handledNames: new Set(['executor_mcp_call', 'executor_mcp_tools']),
  mcpCatalog: async (server) => ({ server, tools }),
  timeoutErrorFor: () => null,
  timeoutMsFor: () => 100,
})

test('computer tool discovery with a blank optional server stays in the local catalogue', () => {
  const catalog = new ToolCatalog(executorCatalogOperations([{ toolName: 'terminal_session_start',
    description: 'Start a terminal on the computer.', inputSchema: schema }]))
  for (const server of [undefined, '', '  ']) {
    const args = { action: 'search', capabilityId: 'local-computers', server, groupId: '', query: 'terminal' }
    assert.equal(isLocalProgramInspection(args), false)
    assert.equal(localProgramTimingName('tool_catalog', args, new Map()), 'tool_catalog')
    const found = catalog.execute(computerCatalogArguments(args))
    assert.equal(found.success, true)
    assert.equal(JSON.parse(found.output).operations[0]?.id, 'terminal_session_start')
  }
  assert.equal(isLocalProgramInspection({ action: 'search', capabilityId: 'local-computers', server: 'kelpie' }), true)
})

for (const kind of ['stop', 'pause'] as const) {
  for (const watchAborted of [true, false]) {
  test(`a ${kind} during restored discovery reaches the loop lifecycle (watch aborted: ${watchAborted})`, async () => {
    const controller = new AbortController()
    const toolset = fixture([tool(schema)])
    let reads = 0
    toolset.mcpCatalog = async (_server, _callId, _executorId, signal) => {
      assert.equal(signal, controller.signal)
      reads += 1
      const interruption = new RunInterruption(kind)
      if (watchAborted) controller.abort(interruption)
      throw interruption
    }
    const restored = await createLocalProgramRun({
      catalog: new ToolCatalog([]), toolset, signal: controller.signal, selectedOperationIds: null,
      resume: { localProgramSources: [{ server: 'kelpie' }, { server: 'kelpie' }] } as LoopResumeState,
    })
    assert.equal(reads, 1)
    assert.deepEqual(restored.sources, [])
    assert.equal(restored.calls.size, 0)
  })
  }
}

test('repeated crash-checkpoint resumes use unique catalog-restore callIds', async () => {
  const seenCallIds: string[] = []
  const resume = { localProgramSources: [{ server: 'kelpie' }] } as LoopResumeState
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const toolset = fixture([tool(schema)])
    toolset.mcpCatalog = async (server, callId) => {
      seenCallIds.push(callId)
      return { server, tools: [tool(schema)] }
    }
    const restored = await createLocalProgramRun({
      catalog: new ToolCatalog([]), toolset, selectedOperationIds: null, resume,
    })
    assert.equal(restored.sources.length, 1)
  }
  assert.equal(seenCallIds.length, 2)
  assert.notEqual(seenCallIds[0], seenCallIds[1])
  assert.match(seenCallIds[0]!, /^catalog-restore-0-/u)
  assert.match(seenCallIds[1]!, /^catalog-restore-0-/u)
})

test('cold program search returns copyable IDs and never activates unrelated tools', async () => {
  const catalog = new ToolCatalog([])
  const calls = new Map()
  const wanted = { ...tool(schema), name: 'kelpie_get_tabs', description: 'List browser tabs.' }
  const tools = [wanted, ...Array.from({ length: 155 }, (_, i) => ({
    ...tool(schema), name: `unrelated_${i}`, description: 'Different operation. '.repeat(100),
  }))]
  const result = await inspectLocalProgram(catalog, fixture(tools), calls, source, 'search', 0, 'get_tabs')
  const page = JSON.parse(result.output)
  assert.equal(page.operations.length, 1)
  const name = localProgramOperation(source, wanted).operation.descriptor.toolName
  assert.equal(page.operations[0].id, name)
  assert.equal(calls.get(name)?.tool, 'kelpie_get_tabs')
  assert.deepEqual(catalog.snapshot().activeIds, [])
  assert.equal(catalog.execute({ action: 'load', operationIds: [name] }).success, true)
  assert.deepEqual(catalog.snapshot().descriptors[1]?.inputSchema, schema)
})

test('discovered tools and cold catalog reads reserve their actual transport time', () => {
  const entry = localProgramOperation(source, tool(schema))
  const calls = new Map([[entry.operation.descriptor.toolName, entry.call]])
  const timeouts = executorToolTimeouts(name => name === 'executor_mcp_call' ? 'mcp.call'
    : name === 'executor_mcp_tools' ? 'mcp.tools' : undefined)
  const name = localProgramTimingName(entry.operation.descriptor.toolName, {}, calls)
  assert.equal(timeouts.timeoutMsFor(name), timeouts.timeoutMsFor('executor_mcp_call'))
  assert.ok(timeouts.timeoutMsFor(name)! > 60_000)
  for (const action of ['open', 'search']) {
    assert.equal(localProgramTimingName('tool_catalog', {
      action, capabilityId: 'local-computers', server: 'kelpie',
    }, calls), 'executor_mcp_tools')
  }
  assert.equal(localProgramTimingName('tool_catalog', { action: 'load' }, calls), 'tool_catalog')
  assert.equal(localProgramTimingName('unknown', {}, calls), 'unknown')
})

test('reviewed local programs enter the same bounded guide, descriptor and activation snapshot', async () => {
  const catalog = new ToolCatalog([], undefined, [{ capabilityId: 'local-computers',
    capabilityLabel: 'Local computers', capabilityBrief: 'Use reviewed computer programs.',
    entries: [{ id: 'program:kelpie', summary: 'kelpie', guide: 'Inspect the program.' }] }])
  const calls = new Map()
  const toolset = fixture([tool(schema)])
  assert.deepEqual(localProgramServers(toolset), ['kelpie'])
  assert.deepEqual(catalog.snapshot().descriptors.map((item) => item.toolName), ['tool_catalog'])
  const inspected = await inspectLocalProgram(catalog, toolset, calls, source, 'call-1')
  assert.equal(inspected.success, true)
  assert.ok(!inspected.output.includes('inputSchema'))
  const [name] = calls.keys()
  assert.ok(name?.startsWith('nessie_'))
  // The model must be able to copy the discovered ID through the same
  // redaction boundary that every tool result crosses before activation.
  assert.ok(truncateToolResult(inspected.output).includes(name))
  assert.equal(catalog.execute({ action: 'load', operationIds: [name] }).success, true)
  const active = catalog.snapshot()
  assert.deepEqual(active.descriptors.map((item) => item.toolName), ['tool_catalog', name])
  assert.deepEqual(active.descriptors[1]?.inputSchema, schema)
  assert.equal(catalog.execute({ action: 'release', operationIds: [name] }).success, true)
  assert.deepEqual(catalog.snapshot().activeIds, [])
  assert.equal(catalog.execute({ action: 'load', operationIds: [name] }).success, true)
  const fresh = new ToolCatalog([], undefined, [{ capabilityId: 'local-computers',
    capabilityLabel: 'Local computers', capabilityBrief: 'Use reviewed computer programs.', entries: [] }])
  await inspectLocalProgram(fresh, toolset, new Map(), source, 'restore')
  fresh.restore(active.activeIds)
  assert.deepEqual(fresh.snapshot().activeIds, active.activeIds)
})

test('local operation IDs survive redaction while credentials in program descriptions remain masked', async () => {
  const credential = 'sk-proj-' + 'Ab9Xz2Kp7Qr4Lm8Nv3Tw6Yc1Df5Gh0Js'.repeat(3)
  const offered = { ...tool(schema), name: 'kelpie_get_device_info',
    description: `Read the device. Credential: ${credential}` }
  const catalog = new ToolCatalog([])
  const calls = new Map()
  const inspected = await inspectLocalProgram(catalog, fixture([offered]), calls, source, 'redaction')
  const output = truncateToolResult(inspected.output)
  const [name] = calls.keys()
  assert.ok(output.includes(name))
  assert.ok(!output.includes(credential))
  assert.equal(catalog.execute({ action: 'load', operationIds: [name] }).success, true)
  assert.equal(calls.get(name)?.tool, offered.name)
})

test('source and schema revision bind a collision-safe name; giant schema never gets truncated', () => {
  const first = localProgramOperation(source, tool(schema))
  const changed = localProgramOperation(source, tool({ type: 'object', properties: { count: { type: 'integer' } } }))
  const other = localProgramOperation({ ...source, executorId: 'machine-2' }, tool(schema))
  assert.notEqual(first.operation.descriptor.toolName, changed.operation.descriptor.toolName)
  assert.notEqual(first.operation.descriptor.toolName, other.operation.descriptor.toolName)
  const widest = localProgramOperation({ server: 's'.repeat(128), executorId: 'm'.repeat(128) },
    { ...tool(schema), name: 't'.repeat(128) })
  assert.ok(widest.operation.descriptor.toolName.length <= 64)
  assert.match(widest.operation.descriptor.toolName, /^[A-Za-z0-9_-]+$/)
  const giant = localProgramOperation(source, tool({ type: 'object', description: 'x'.repeat(70_000) }))
  const catalog = new ToolCatalog([giant.operation])
  const refusal = catalog.execute({ action: 'load', operationIds: [giant.operation.descriptor.toolName] })
  assert.equal(refusal.success, false)
  assert.match(refusal.output, /schema_too_large/)
  assert.deepEqual(catalog.snapshot().activeIds, [])
})

test('the outer loop preserves argument-specific catalog deadlines and ordering', async () => {
  const calls = new Map()
  const args = { action: 'search', capabilityId: 'local-computers', server: 'kelpie', query: 'tabs' }
  const resolved: string[] = []
  const order: string[] = []
  let turn = 0
  const result = await runAgenticLoop({
    budget: { maxIterations: 4, maxToolCalls: 4, maxWallclockMs: 10_000,
      maxTokens: 10_000, maxCostCents: 10, toolIdleLimitMs: 5 },
    callbacks: { onIterationStart: async () => undefined, onTextDelta: async () => undefined,
      onToolCallStart: async () => undefined, onToolCallEnd: async () => undefined,
      onBudgetExhausted: async () => assert.fail('catalog reads fit the admitted budget') },
    initialMessages: [{ role: 'user', content: 'Find the browser tools.' }],
    tools: new ToolCatalog([]).snapshot().descriptors,
    toolTimeoutMsFor: (name, actual) => {
      assert.deepEqual(actual, args)
      resolved.push(localProgramTimingName(name, actual, calls))
      return 5_000
    },
    dispatchesInOrder: (name, actual) => localProgramTimingName(name, actual, calls) === 'executor_mcp_tools',
    executeTool: async (_name, _args, id) => {
      order.push(`start:${id}`)
      await delay(25)
      order.push(`end:${id}`)
      return { output: 'Catalog ready.', success: true, inputSummary: 'Catalog' }
    },
    runInference: async () => ({ invocations: [], model: 'fixture', provider: 'openai', requestId: 'catalog',
      outputText: turn++ === 0 ? '' : 'Done.',
      toolCalls: turn === 1 ? ['first', 'second'].map(id => ({ toolCallId: id,
        toolName: 'tool_catalog', arguments: args })) : [] } satisfies InferenceResult),
  })
  assert.equal(result.finalText, 'Done.')
  assert.deepEqual(resolved, ['executor_mcp_tools', 'executor_mcp_tools'])
  assert.deepEqual(order, ['start:first', 'end:first', 'start:second', 'end:second'])
  assert.ok(result.messages.filter(message => message.role === 'tool')
    .every(message => String(message.content).includes('Catalog ready.')))
})
