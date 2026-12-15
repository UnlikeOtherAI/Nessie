import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { ExplicitGoalIntentAdmissionError, loadExplicitGoalIntent } from './explicit-goal-intent.js'

const messageId = 'human-message'
const humanId = 'human-one'
const threadId = 'thread-one'
const payload = {
  actorContext: { actor: { actorId: humanId, actorType: 'user' } },
  interactive: true,
  messageId,
} as RunExecuteJobPayload

const fixture = (overrides: {
  batch?: Array<Record<string, unknown>>
  message?: Record<string, unknown>
  run?: Record<string, unknown>
} = {}) => {
  const message = {
    deletedAt: null, metadata: { authorship: 'person', explicitGoalIntent: true },
    role: 'user', rootMessageId: null, threadId, userId: humanId, ...overrides.message,
  }
  const run = {
    triggerMessageId: messageId, continuationOfRunId: null, restartOfRunId: null,
    delegationRootRunId: null, goalOwnerId: null, ...overrides.run,
  }
  const prisma = {
    message: { findUnique: async () => message, findMany: async () => overrides.batch ?? [] },
    run: { findUnique: async () => run },
  } as unknown as Pick<PrismaClient, 'message' | 'run'>
  return prisma
}
const load = (prisma = fixture(), source = payload) => loadExplicitGoalIntent(prisma, {
  payload: source, runId: 'run-one', threadId,
})

test('the exact authenticated Set goal source survives a same-run crash replay', async () => {
  assert.equal(await load(), true)
  assert.equal(await load(), true)
  assert.equal(await load(fixture({ run: { goalOwnerId: 'bound-goal' } })), false)
  assert.equal(await load(fixture({ run: {
    goalOwnerId: 'bound-goal', continuationOfRunId: 'owner-run', delegationRootRunId: 'owner-run',
  } }), { ...payload, interactive: false }), false)
  assert.equal(await load(fixture({ run: {
    goalOwnerId: 'bound-goal', delegationRootRunId: 'owner-run',
  } }), { ...payload, interactive: false, actorContext: {
    ...payload.actorContext, actor: { ...payload.actorContext.actor, actorType: 'agent' },
  } }), false)
})

test('ordinary human turn and untrusted marker cannot gain explicit Goal admission', async () => {
  assert.equal(await load(fixture({ message: { metadata: { authorship: 'person' } } })), false)
  assert.equal(await load(fixture({ message: { metadata: { explicitGoalIntent: true } } })), false)
  assert.equal(await load(fixture({ message: { role: 'assistant' } })), false)
})

test('mixed pending turn, changed source, actor and restart fail before ordinary inference', async () => {
  const cases = [
    { prisma: fixture(), source: { ...payload, batchMessageIds: [messageId, 'another-human'] } },
    { prisma: fixture(), source: { ...payload, actorContext: {
      ...payload.actorContext, actor: { ...payload.actorContext.actor, actorId: 'other-human' },
    } } },
    { prisma: fixture({ run: { triggerMessageId: 'other-message' } }), source: payload },
    { prisma: fixture({ run: { restartOfRunId: 'earlier-run' } }), source: payload },
    { prisma: fixture({ run: { continuationOfRunId: 'earlier-run' } }), source: payload },
    { prisma: fixture({ run: { delegationRootRunId: 'parent-run' } }), source: payload },
    { prisma: fixture({ message: { deletedAt: new Date() } }), source: payload },
    { prisma: fixture({ message: { rootMessageId: 'another-source' } }), source: payload },
  ]
  for (const { prisma, source } of cases) {
    await assert.rejects(load(prisma, source as RunExecuteJobPayload), ExplicitGoalIntentAdmissionError)
  }
  await assert.rejects(load(fixture({
    message: { metadata: { authorship: 'person' } },
    batch: [{ role: 'user', metadata: { authorship: 'person', explicitGoalIntent: true } }],
  }), { ...payload, messageId: 'later-human', batchMessageIds: [messageId, 'later-human'] }),
  ExplicitGoalIntentAdmissionError)
})
