import assert from 'node:assert/strict'
import test from 'node:test'
import { inheritProtectedRunContext, readRunGoalAssignment } from './context-assignment.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'

for (const kind of ['ordinary root', 'generic helper', 'policy trial']) {
  test(`${kind} sharing a technical envelope does not require a Goal owner`, async () => {
    let reads = 0
    const deps = { prisma: { run: { findUniqueOrThrow: () => {
      reads += 1
      return Promise.resolve({ goalOwnerKind: null, goalOwnerId: null })
    } } } } as unknown as ExecutionDependencies
    const context = { run: { id: kind, goalOwnerId: null, goalBudgetRootRunId: 'technical-root' } } as RunContext
    const result = await readRunGoalAssignment(deps, {} as RunExecuteJobPayload, context)
    assert.equal(result, null)
    assert.equal(reads, 1)
  })
}


const unstartedParent = () => ({
  agentId: 'agent', threadId: 'thread', triggerMessageId: 'message', status: 'failed',
  startedAt: null, contextViewRevision: 0, goalOwnerId: null, goalBudgetRootRunId: null,
  delegationInvocationId: null, delegationRootRunId: null, continuationOfRunId: null,
  checkpoint: null, _count: { toolCalls: 0, toolEffects: 0 },
})
const restartFixture = (options: { parent?: Record<string, unknown>; notice?: boolean; attempts?: number;
  continuation?: boolean } = {}) => {
  const parent = { ...unstartedParent(), ...options.parent }
  const deps = { prisma: {
    run: { findUnique: async (query: { select: { contextView?: boolean } }) =>
      query.select.contextView ? { contextView: null } : parent },
    localInferenceAttempt: { count: async () => options.attempts ?? 0 },
    message: { findFirst: async () => options.notice === false ? null : { id: 'server-refusal' } },
  } } as unknown as ExecutionDependencies
  const context = { agent: { id: 'agent' }, run: { id: 'child', threadId: 'thread',
    restartOfRunId: 'parent', continuationOfRunId: options.continuation ? 'parent' : null,
    delegationInvocationId: null } } as unknown as RunContext
  const payload = { messageId: 'message' } as RunExecuteJobPayload
  return { deps, context, payload }
}

test('Restart can freshly admit an exact local request that was refused before execution', async () => {
  const { deps, payload, context } = restartFixture()
  assert.equal(await inheritProtectedRunContext(deps, payload, context), null)
})

for (const [name, options] of [
  ['a started run', { parent: { startedAt: new Date() } }],
  ['an admitted manifest revision', { parent: { contextViewRevision: 1 } }],
  ['a different trigger', { parent: { triggerMessageId: 'other-message' } }],
  ['another agent', { parent: { agentId: 'other-agent' } }],
  ['another conversation', { parent: { threadId: 'other-thread' } }],
  ['a Goal assignment', { parent: { goalOwnerId: 'owner' } }],
  ['a technical budget already admitted', { parent: { goalBudgetRootRunId: 'root' } }],
  ['a saved checkpoint', { parent: { checkpoint: { id: 'checkpoint' } } }],
  ['a recorded tool effect', { parent: { _count: { toolCalls: 0, toolEffects: 1 } } }],
  ['a recorded tool call', { parent: { _count: { toolCalls: 1, toolEffects: 0 } } }],
  ['a physical inference attempt', { attempts: 1 }],
  ['a missing server refusal doorway', { notice: false }],
  ['a continuation', { continuation: true }],
] as const) {
  test(`missing parent context still fails closed for ${name}`, async () => {
    const { deps, payload, context } = restartFixture(options)
    await assert.rejects(inheritProtectedRunContext(deps, payload, context),
      /Required parent assignment manifest is unavailable/)
  })
}
