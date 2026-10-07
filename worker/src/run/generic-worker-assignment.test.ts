import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { GenericWorkerAssignmentSchema } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { RunContext } from './execute/types.js'
import { admitGenericWorkerContext, assertGenericWorkerParent, genericWorkerOperationIds } from './generic-worker-assignment.js'

const fixture = (lane: 'cloud' | 'subscription' | 'local' = 'cloud') => {
  const authorityAgentId = randomUUID()
  const binding = randomUUID()
  const assignment = GenericWorkerAssignmentSchema.parse({ version: 1, task: 'Ověř přesné formulářové hodnoty.',
    capabilityIds: ['local-computers'], expectedOutput: 'Exact persisted form values and receipt.',
    authorityAgentId, executionIdentity: lane === 'cloud' ? 'temporary_agent' : 'same_principal',
    model: { version: 1, lane, provider: lane === 'cloud' ? 'openai' : lane === 'local' ? 'local/ollama' : 'subscription/codex',
      model: 'parent-exact', effort: 'high', ...(lane === 'local' ? { localBindingId: binding, localBindingRevision: 2, localHostEpoch: 3,
        localHostId: randomUUID(), localManifestDigest: 'a'.repeat(64), localContextWindowTokens: 8192 } : {}),
      ...(lane === 'subscription' ? { subscriptionId: binding, subscriptionEpoch: 4, fundingVersion: 'v1' } : {}) } })
  const context = { agent: { id: lane === 'cloud' ? randomUUID() : authorityAgentId,
    model: 'edited-after-admission', provider: 'edited-route', effort: 'none', localInferenceBindingId: binding },
  run: { id: randomUUID(), delegationInvocationId: randomUUID(),
    modelSubscriptionId: binding } } as unknown as RunContext
  const parentRunId = randomUUID()
  const record = { parentRunId, rootRunId: parentRunId, targetRunId: context.run.id, targetAgentId: context.agent.id,
    workerAssignment: assignment, status: 'working', depth: 1 }
  const prisma = { run: { findUniqueOrThrow: async () => ({ id: parentRunId, delegationInvocationId: null,
    delegationDepth: 0, delegationRootRunId: null }) },
  agentDelegation: { findUniqueOrThrow: async () => record } } as unknown as PrismaClient
  return { context, prisma, record, assignment }
}

test('every admitted lane restores the exact model/effort, with isolated assignment state', async () => {
  for (const lane of ['cloud', 'subscription', 'local'] as const) {
    const f = fixture(lane)
    await admitGenericWorkerContext(f.prisma, f.context)
    assert.equal(f.context.agent.model, 'parent-exact')
    assert.equal(f.context.agent.effort, 'high')
    assert.deepEqual(genericWorkerOperationIds(f.assignment, new Set(['spawn_subtask', 'delegate', 'executor_mcp_call'])),
      new Set(['executor_mcp_call']))
  }
})

test('cancelled, nested, resumed or revoked-principal assignments fail before inference', async () => {
  const f = fixture('local')
  f.context.agent.localInferenceBindingId = randomUUID()
  await assert.rejects(admitGenericWorkerContext(f.prisma, f.context), /consent changed/)
  f.record.status = 'cancelled'
  await assert.rejects(admitGenericWorkerContext(f.prisma, f.context), /no longer active/)
  f.record.status = 'working'
  f.record.targetRunId = randomUUID()
  await assert.rejects(admitGenericWorkerContext(f.prisma, f.context), /no longer active/)
})


test('generic, design and unbound lead parents cannot acquire helper continuation authority', async () => {
  for (const kind of ['temporary', 'design', 'lead']) {
    const parent = { id: randomUUID(), delegationInvocationId: randomUUID() }
    const prisma = { run: { findUniqueOrThrow: async () => parent },
      agentDelegation: { findUniqueOrThrow: async () => ({ kind, workerAssignment: null, outcomeJobId: null }) },
    } as unknown as PrismaClient
    await assert.rejects(assertGenericWorkerParent(prisma, parent.id), /Nested generic/)
  }
})
