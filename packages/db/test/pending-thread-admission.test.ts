import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import {
  pendingRunAdmissionJoins,
  pendingRunSweepAdmission,
  readPendingRunAdmissions,
} from '../src/independent-run-admission.js'
import { sweepPendingThreadMessages } from '../src/thread-serialization.js'
import { seedLiveness } from './run-liveness-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a queued wake checks only its own parent and still respects revocation', async t => {
  const db = new PrismaClient()
  const { agentId, threadId, organizationId, cleanup } = await seedLiveness(db)
  t.after(async () => {
    try {
      await db.runThreadPendingMessage.deleteMany({ where: { threadId } })
      await cleanup()
    } finally {
      await db.$disconnect()
    }
  })
  const { channel } = await db.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  const makeSource = async () => {
    const rule = await db.agentTrigger.create({ data: { agentId, type: 'interval' } })
    const receipt = await db.agentTriggerDelivery.create({ data: {
      triggerId: rule.id, source: 'scheduler', status: 'delivered',
    } })
    return { triggerId: rule.id, triggerDeliveryId: receipt.id }
  }
  const origin = await makeSource()
  const parent = await db.run.create({ data: {
    ...origin, agentId, threadId, status: 'completed', finishedAt: new Date(),
  } })
  const direct = await makeSource()
  const enqueue = async (launchParentRunId: string | null) => {
    const message = await db.message.create({ data: { threadId, role: 'system', content: 'Check the ticket' } })
    const pending = await db.runThreadPendingMessage.create({ data: {
      ...direct, agentId, threadId, channelId: channel.id, messageId: message.id, launchParentRunId,
      actorContext: { actor: { actorType: 'agent', actorId: agentId, roles: ['system'] },
        tenant: { organizationId, teamId: channel.teamId }, actionContext: { requestId: randomUUID() } },
    } })
    return pending.seq
  }
  const standalone = await enqueue(null)
  const dependent = await enqueue(parent.id)
  const keys = [standalone, dependent]
  const eligible = async () => {
    const sweep = await db.$queryRaw<{ seq: bigint }[]>(Prisma.sql`
      SELECT p.seq FROM run_thread_pending_messages p
      ${pendingRunAdmissionJoins}
      WHERE p.seq IN (${Prisma.join(keys)}) AND ${pendingRunSweepAdmission()}`)
    const admitted = await readPendingRunAdmissions(db, keys)
    assert.deepEqual(new Set(sweep.map(row => row.seq)), admitted)
    return admitted
  }
  assert.deepEqual(await eligible(), new Set(keys))
  await db.agentTrigger.update({ where: { id: origin.triggerId }, data: { enabled: false } })
  assert.deepEqual(await eligible(), new Set([standalone]))
  await db.agentTrigger.update({ where: { id: direct.triggerId }, data: { enabled: false } })
  assert.deepEqual(await readPendingRunAdmissions(db, keys), new Set())
})

test('a failed thread transaction does not abort the rest of a recovery sweep', async t => {
  const agentId = randomUUID()
  const slots = [randomUUID(), randomUUID()].map(threadId => ({ threadId, agentId, principalUserId: null }))
  const fault = new Error('expired transaction')
  const report = t.mock.method(console, 'error', () => {})
  let attempts = 0
  const db = {
    $queryRaw: async () => slots,
    $transaction: async () => {
      if (++attempts === 1) throw fault
      return randomUUID()
    },
  } as unknown as PrismaClient
  assert.equal(await sweepPendingThreadMessages(db), 1)
  assert.equal(attempts, 2)
  assert.equal(report.mock.callCount(), 1)
  assert.deepEqual(report.mock.calls[0]?.arguments.slice(1), [agentId, slots[0]!.threadId, fault])
})
