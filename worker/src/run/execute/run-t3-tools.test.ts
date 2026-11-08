import assert from 'node:assert/strict'
import test from 'node:test'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { executorT3ToolOperations } from '@nessie/schemas/t3-session'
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
  const swapped = { ...actor, tenant: { ...actor.tenant, teamId: other } }
  assert.match((await execute(name, args, 'swapped', swapped)).output, /TOOL_NOT_GRANTED/)
})

test('absent production dependencies add no ordinary T3 tools', async () => {
  const native = empty()
  assert.equal(await attachRunT3Tools({} as ExecutionDependencies, context, actor, native), native)
  const implemented = executorT3ToolOperations().find(operation => operation.name === name)
  assert.ok(implemented && implemented.kind === 'finite' && implemented.receipt === 'none')
})
