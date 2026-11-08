import assert from 'node:assert/strict'
import test from 'node:test'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { TeamIdSchema } from '@nessie/executor-protocol/ids'
import { executorT3ToolOperations } from '@nessie/schemas/t3-session'
import { T3_CATALOG_TOOL_OPERATIONS } from '@nessie/schemas/t3-session/catalog'
import { createRunToolCatalog } from '../tool-catalog-adapter.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import type { McpToolset } from '../mcp-toolset.js'
import { attachRunT3Tools } from './run-t3-tools.js'
import { createExecutorToolExecution } from './executor-tool-execution.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const id = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const name = 't3_session_rpc_orchestration_getThreadTitles'
const actor = { actor: { actorType: 'user', actorId: other },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'fixture', agentId: id } } as AuthorizedActionContext
const context = { agent: { id }, channel: { id }, task: { id }, run: { id, threadId: id },
  consumedSources: { add: () => { throw new Error('unadmitted data must not be disclosed') } } } as unknown as RunContext
const empty = (): ExecutorToolset => ({ codingSessions: null, descriptors: [], handledNames: new Set(),
  dispatch: async () => { throw new Error('T3 must not use the native command dispatcher') },
  mcpCatalog: async () => { throw new Error('T3 must not use an HTTP/MCP proxy') },
  finishCatalogRead: async () => undefined, timeoutErrorFor: () => null, timeoutMsFor: () => undefined })

test('real worker composition registers only supported named grants and dispatch re-reads withdrawal', async () => {
  let policy: Record<string, boolean> = { coding_sessions_read: true, [name]: true }
  let reads = 0
  let registryEnabled = true
  const db = {
    agent: { findUnique: async () => {
      reads++
      return { organizationId: id, deletedAt: null, toolPolicy: policy }
    } },
    toolRegistryEntry: { findMany: async (query: { where: { toolId: { in: string[] } } }) =>
      registryEnabled ? query.where.toolId.in.map(toolId => ({ toolId })) : [] },
  }
  const deps = { prisma: { ...db, $transaction: async (fn: (tx: typeof db) => unknown) => fn(db) },
    personalInferenceConfig: { mode: 'local', api: { publicUrl: 'https://api.example.test' } },
    humanAuthorityAdmission: {}, executorCommandEncryptionSecret: 'synthetic-encryption-key',
  } as unknown as ExecutionDependencies
  const withheldPolicies: Array<Record<string, boolean>> = [
    { coding_sessions_read: true },
    { [name]: true },
    { coding_sessions_execute: true, [name]: true },
    { coding_sessions_read: true, t3_session_rpc_vcs_listRefs: true },
  ]
  for (const withheld of withheldPolicies) {
    policy = withheld
    const native = empty()
    assert.equal(await attachRunT3Tools(deps, context, actor, native), native,
      'a scope, named key, wrong scope or unsupported binding alone cannot register a tool')
  }
  policy = { coding_sessions_read: true, [name]: true }
  const toolset = await attachRunT3Tools(deps, context, actor, empty())
  assert.deepEqual([...toolset.handledNames], [name])
  assert.equal(toolset.timeoutMsFor(name), 30_000)
  const catalog = createRunToolCatalog({ builtins: [], executorDescriptors: toolset.descriptors,
    mcpToolset: { entries: [] } as unknown as McpToolset, codingSessions: toolset.t3Tools?.catalog })
  assert.equal(catalog.hasOperation(name), true)
  assert.ok(catalog.execute({ action: 'load', operationIds: [name] }).success)
  const execute = createExecutorToolExecution(deps, context, toolset)
  const args = { executorId: other, environmentId: 'environment:原本', input: { threadIds: ['thread:český'] } }
  const before = reads
  policy = {}
  const denied = await execute(name, args, 'call:retry', actor)
  assert.equal(denied.success, false)
  assert.match(denied.output, /TOOL_NOT_GRANTED/)
  assert.ok(reads > before, 'a loaded catalog cannot retain the old protected policy')
  policy = { coding_sessions_execute: true, [name]: true }
  assert.equal((await execute(name, args, 'call:retry', actor)).success, false)
  policy = { coding_sessions_read: true, [name]: true }
  registryEnabled = false
  assert.equal((await execute(name, args, 'call:retry', actor)).success, false)
  registryEnabled = true
  const unavailable = await execute(name, args, 'call:retry', actor)
  assert.equal(unavailable.success, false)
  assert.match(unavailable.output, /CODING_SESSION_READ_UNAVAILABLE/,
    'actual gateway refuses without actual human/source/runtime authority; no successful fake producer')
  assert.equal((await toolset.dispatch(name, args, 'bypass')).success, false)
  const swapped = { ...actor, tenant: { ...actor.tenant, teamId: TeamIdSchema.parse(other) } }
  assert.match((await execute(name, args, 'swapped', swapped)).output, /TOOL_NOT_GRANTED/)
})

test('absent production dependencies add no ordinary T3 tools', async () => {
  const native = empty()
  assert.equal(await attachRunT3Tools({} as ExecutionDependencies, context, actor, native), native)
  const implemented = executorT3ToolOperations().find(operation => operation.name === name)
  assert.ok(implemented && implemented.kind === 'finite' && implemented.receipt === 'none')
})

test('ordinary launch composition requires exact execute grant and preserves uncertainty across tool call IDs', async () => {
  const launchName = 't3_session_rpc_orchestration_launchThread'
  let policy: Record<string, boolean> = {}
  let registryEnabled = true
  const protectedLaunchAccess: string[] = []
  const forbiddenAccess = (table: string) => async () => {
    protectedLaunchAccess.push(table)
    throw new Error('Missing source authority must prevent attempt/runtime access')
  }
  const db = {
    executorT3Relay: { findUnique: forbiddenAccess('relay') },
    executorT3ExecutionInspection: { findUnique: forbiddenAccess('inspection') },
    executorT3Delivery: { findUnique: forbiddenAccess('delivery') },
    executorT3CommandReceipt: { findUnique: forbiddenAccess('receipt') },
    executorT3Runtime: { findUnique: forbiddenAccess('runtime') },
    agent: { findUnique: async () => ({ organizationId: id, deletedAt: null, toolPolicy: policy }) },
    toolRegistryEntry: { findMany: async (q: { where: { toolId: { in: string[] } } }) =>
      registryEnabled ? q.where.toolId.in.map(toolId => ({ toolId })) : [] },
  }
  const deps = { prisma: { ...db, $transaction: async (fn: (tx: typeof db) => unknown) => fn(db) },
    personalInferenceConfig: { mode: 'local', api: { publicUrl: 'https://api.example.test' } },
    humanAuthorityAdmission: {}, executorCommandEncryptionSecret: 'synthetic-encryption-key',
  } as unknown as ExecutionDependencies
  const withheld: Array<Record<string, boolean>> = [
    { coding_sessions_read: true, [launchName]: true },
    { coding_sessions_execute: true }, { [launchName]: true },
    { coding_sessions_execute: true, t3_session_rpc_orchestration_dispatchCommand: true },
  ]
  for (const missing of withheld) {
    policy = missing
    const native = empty()
    assert.equal(await attachRunT3Tools(deps, context, actor, native), native)
  }
  const grant = { coding_sessions_execute: true, [launchName]: true }
  policy = grant
  const toolset = await attachRunT3Tools(deps, context, actor, empty())
  assert.deepEqual([...toolset.handledNames], [launchName])
  const catalog = createRunToolCatalog({ builtins: [], executorDescriptors: toolset.descriptors,
    mcpToolset: { entries: [] } as unknown as McpToolset, codingSessions: toolset.t3Tools?.catalog })
  assert.ok(catalog.hasOperation(launchName))
  assert.ok(catalog.execute({ action: 'load', operationIds: [launchName] }).success)
  // Both ordinary main and inline execution use this actor-bearing entry point.
  const execute = createExecutorToolExecution(deps, context, toolset)
  const commandId = 'command:spustit/原文'
  const args = { executorId: other, environmentId: 'prostředí/原文', commandId, input: {
    commandId, projectId: 'project:原文', threadId: 'thread:原文', title: 'Původní vlákno',
    modelSelection: { instanceId: 'codex', model: 'fixture-model' }, runtimeMode: 'full-access',
    interactionMode: 'default', workspaceStrategy: { type: 'root' },
  } }
  const first = await execute(launchName, args, 'main-call', actor)
  const second = await execute(launchName, args, 'inline-call', actor)
  assert.equal(first.success, false)
  assert.match(first.output, /CODING_SESSION_EXECUTION_UNAVAILABLE/)
  assert.match(first.output, /reconcile_same_command/)
  assert.ok(first.output.includes(commandId))
  assert.equal(second.output, first.output, 'tool call identity cannot create a fresh mutation attempt')
  for (const injected of [{ retry: false }, { disposition: 'unrecorded' },
    { readerId: id }, { correlationId: 'replacement' }, { runtimeGeneration: 'caller-route' }]) {
    for (const callId of ['main-call', 'inline-call']) {
      const rejected = await execute(launchName, { ...args, ...injected }, callId, actor)
      assert.equal(rejected.success, false)
      assert.match(rejected.output, /CODING_SESSION_INPUT_REJECTED/)
    }
  }
  const withdrawals: Array<Record<string, boolean>> = [
    {}, { coding_sessions_read: true, [launchName]: true }, { [launchName]: true },
  ]
  for (const revoked of withdrawals) {
    policy = revoked
    assert.match((await execute(launchName, args, 'retry', actor)).output, /TOOL_NOT_GRANTED/)
  }
  policy = grant
  registryEnabled = false
  assert.match((await execute(launchName, args, 'retry', actor)).output, /TOOL_NOT_GRANTED/)
  registryEnabled = true
  const swapped = { ...actor, tenant: { ...actor.tenant, teamId: TeamIdSchema.parse(other) } }
  assert.match((await execute(launchName, args, 'retry', swapped)).output, /TOOL_NOT_GRANTED/)
  assert.equal((await toolset.dispatch(launchName, args, 'no-actor')).success, false)
  assert.deepEqual(protectedLaunchAccess, [], 'neither main nor inline can read attempts before current source admission')
})

test('catalog composition uses exact canonical grants and refuses revoked or absent source authority', async () => {
  let policy: Record<string, boolean> = {}
  let sourceReads = 0
  let registryEnabled = true
  const db = {
    agent: { findUnique: async () => ({ organizationId: id, deletedAt: null, toolPolicy: policy }) },
    toolRegistryEntry: { findMany: async (q: { where: { toolId: { in: string[] } } }) =>
      registryEnabled ? q.where.toolId.in.map(toolId => ({ toolId })) : [] },
    executorT3Environment: { findUnique: async () => { sourceReads++; return null } },
  }
  const deps = { prisma: { ...db, $transaction: async (fn: (tx: typeof db) => unknown) => fn(db) },
    personalInferenceConfig: { mode: 'local', api: { publicUrl: 'https://api.example.test' } },
    humanAuthorityAdmission: {}, executorCommandEncryptionSecret: 'synthetic-encryption-key',
  } as unknown as ExecutionDependencies
  for (const operation of T3_CATALOG_TOOL_OPERATIONS) {
    const grant = { coding_sessions_read: true, [operation.grantKey]: true }
    policy = grant
    const toolset = await attachRunT3Tools(deps, context, actor, empty())
    const catalog = createRunToolCatalog({ builtins: [], executorDescriptors: [],
      mcpToolset: { entries: [] } as unknown as McpToolset, codingSessions: toolset.t3Tools?.catalog })
    assert.ok(catalog.hasOperation(operation.name))
    assert.ok(catalog.execute({ action: 'load', operationIds: [operation.name] }).success)
    const execute = createExecutorToolExecution(deps, context, toolset)
    const args = { executorId: other, environmentId: 'prostředí/原文',
      ...(operation.method === 'orchestration.getThreadFamily' ? { threadId: 'rodina/原文' } : {}),
      ...(operation.method === 'orchestration.getOlderSettledThreads' ? { cursor: 'unchanged-cursor' } : {}) }
    const before = sourceReads
    policy = { coding_sessions_execute: true, [operation.grantKey]: true }
    assert.match((await execute(operation.name, args, 'same-call', actor)).output, /TOOL_NOT_GRANTED/)
    policy = { coding_sessions_read: true, [operation.name]: true }
    assert.match((await execute(operation.name, args, 'same-call', actor)).output, /TOOL_NOT_GRANTED/,
      'the adapter name does not invent another canonical operation grant')
    policy = grant
    registryEnabled = false
    assert.match((await execute(operation.name, args, 'same-call', actor)).output, /TOOL_NOT_GRANTED/)
    assert.equal(sourceReads, before)
    registryEnabled = true
    const result = await execute(operation.name, args, 'same-call', actor)
    assert.equal(result.success, false)
    // An opaque cursor is interpreted only by the real service and may already be stale.
    assert.match(result.output, /denied|stale/)
    if (operation.method !== 'orchestration.getOlderSettledThreads') assert.equal(sourceReads, before + 1)
    assert.equal((await toolset.dispatch(operation.name, args, 'bypass')).success, false)
  }
})
