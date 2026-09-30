import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolCatalog } from '@nessie/runtime'
import type { ExecutorMcpTool } from '@nessie/schemas'

import { inspectLocalProgram, localProgramOperation, localProgramServers } from './local-program-catalog.js'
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
  const giant = localProgramOperation(source, tool({ type: 'object', description: 'x'.repeat(30_000) }))
  const catalog = new ToolCatalog([giant.operation])
  const refusal = catalog.execute({ action: 'load', operationIds: [giant.operation.descriptor.toolName] })
  assert.equal(refusal.success, false)
  assert.match(refusal.output, /schema_budget/)
  assert.deepEqual(catalog.snapshot().activeIds, [])
})
