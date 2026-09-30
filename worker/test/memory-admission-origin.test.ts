import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { buildRunMemoryConsolidationJobPayload } from '../src/run/memory-consolidation-payload.js'
import { restoreMemoryAdmissionIdentity } from '../src/run/memory-admission-origin.js'

const uuid = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const identity = { subject: 'original-person', organizationId: 'original-org', teamId: 'original-team', tokenVersion: 19 }
const admission = RunExecuteJobPayloadSchema.parse({
  runId: uuid(1), taskId: uuid(2), agentId: uuid(3), threadId: uuid(4), messageId: uuid(10),
  actorContext: {
    actor: { actorType: 'user', actorId: uuid(5) },
    tenant: { organizationId: uuid(6), teamId: uuid(7) },
    actionContext: { channelId: uuid(8), threadId: uuid(4), effectiveUserId: uuid(5), requestId: 'original', uoaIdentity: identity },
  },
})
const legacy = buildRunMemoryConsolidationJobPayload({
  ...admission,
  actorContext: {
    ...admission.actorContext,
    actionContext: { ...admission.actorContext.actionContext, uoaIdentity: undefined },
  },
})
const client = (payloads: unknown[]) => ({
  queueJob: { findMany: async (query: { where: unknown }) => {
    assert.deepEqual(query.where, { topic: 'run.execute', payload: { path: ['runId'], equals: admission.runId } })
    return payloads.map((payload) => ({ payload }))
  } },
}) as unknown as Pick<PrismaClient, 'queueJob'>

test('recovers omitted identity exclusively from the unique original matching admission', async () => {
  const recovered = await restoreMemoryAdmissionIdentity(client([admission]), legacy)
  assert.deepEqual(recovered.source.uoaIdentity, identity)
  assert.deepEqual(recovered.origin.uoaIdentity, identity)
  assert.deepEqual(recovered, buildRunMemoryConsolidationJobPayload(admission))
})

test('quarantines unavailable, ambiguous, malformed and mismatched historical admission', async () => {
  const otherSubject = RunExecuteJobPayloadSchema.parse({
    ...admission,
    actorContext: { ...admission.actorContext, actor: { actorType: 'user', actorId: uuid(9) },
      actionContext: { ...admission.actorContext.actionContext, effectiveUserId: uuid(9) } },
  })
  for (const payloads of [[], [admission, admission], [{}], [otherSubject], [{ ...admission, taskId: uuid(9) }]]) {
    await assert.rejects(restoreMemoryAdmissionIdentity(client(payloads), legacy), /original admitted UOA identity/)
  }
})

test('an already captured identity is never refreshed from a mutable admission lookup', async () => {
  const captured = buildRunMemoryConsolidationJobPayload(admission)
  await restoreMemoryAdmissionIdentity({ queueJob: { findMany: async () => { throw new Error('must not read') } } } as never, captured)
})
