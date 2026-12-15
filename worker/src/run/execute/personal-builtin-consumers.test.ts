import assert from 'node:assert/strict'
import test from 'node:test'
import { MEMORY_SAVE_TOOL_ID, MEMORY_SEARCH_TOOL_ID } from '@nessie/runtime'
import { createBuiltinToolExecutor } from './builtin-runtime-context.js'
import { recallMemories } from './memory.js'
import { reviewProposedToolAction } from './auto-review.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const ORG = '11111111-1111-4111-8111-111111111111'
const context = () => ({
  run: { id: 'physical-run', threadId: 'thread', personalInferenceSnapshot: { version: 1 } },
  agent: { id: 'agent', agentKind: 'shared', ownerUserId: 'owner', visibility: 'private' },
  channel: { id: 'channel', organizationId: ORG },
  consumedSources: {},
}) as unknown as RunContext
const actor = { actor: { actorId: 'owner', actorType: 'user', roles: [] },
  tenant: { organizationId: ORG }, actionContext: { purpose: 'user_chat' } }

test('personal builtin memory refuses actionably before deployment client, pool or identity reads', async () => {
  const deps = new Proxy({}, { get: (_target, key) => {
    if (key === 'modelClient' || key === 'decisionClient' || key === 'searchConfig') {
      throw new Error('Deployment dependency must not be read')
    }
    return undefined
  } }) as ExecutionDependencies
  const tools = createBuiltinToolExecutor({ deps, context: context(), payload: { actorContext: actor } as never,
    resolvedBuiltinToolIds: new Set([MEMORY_SAVE_TOOL_ID, MEMORY_SEARCH_TOOL_ID]) })
  for (const tool of [MEMORY_SAVE_TOOL_ID, MEMORY_SEARCH_TOOL_ID]) {
    const result = await tools.execute(tool, { content: 'Private memory', query: 'Private memory' },
      actor as never, 'tool-call')
    assert.equal(result.success, false)
    assert.match(result.output, /source-aware memory inference/)
  }
})

test('automatic personal recall omits embeddings/service reads, requested recall refuses', async () => {
  const deps = new Proxy({}, { get: () => { throw new Error('Recall dependency must remain unread') } })
  const input = { actorContext: actor } as never
  assert.deepEqual(await recallMemories(deps as never, context(), input, 'Private query'), {
    localSearch: 'unsearched', learned: null, lineages: [], memories: [], standing: { facts: [], lineages: [] },
  })
  await assert.rejects(recallMemories(deps as never, context(), input, 'Private query', undefined,
    { requestedBy: { userId: 'owner' } as never }), /source-aware inference/)
})

test('unsupported personal reviewer preserves mandatory human approval', async () => {
  const result = await reviewProposedToolAction(async () => {
    throw new Error('This personal source cannot support the required reviewer response format')
  }, { toolName: 'external_action', args: { value: 'Private proposed action' } })
  assert.equal(result.verdict, 'require_approval')
  assert.equal(result.reasonKey, 'unavailable')
  assert.deepEqual(result.invocations, [])
})
