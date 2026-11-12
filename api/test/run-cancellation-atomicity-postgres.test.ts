import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { requestRunCancellation } from '../src/services/runs.js'
import { cleanupWaitingCard, seedWaitingCard } from './agent-card-waiting-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// These are actual Prisma transactions with an injected failure at a durable
// write. Assertions read committed rows from the independent unextended client.
for (const failure of ['ApprovalRequest', 'AgentCard', 'Task', 'TaskEvent', null]) {
  dbTest(`immediate cancellation ${failure ? `rolls back a ${failure} failure` : 'repairs an older partial cancellation'}`, async t => {
    const prisma = new PrismaClient()
    const seed = await seedWaitingCard(prisma)
    t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
    const task = await prisma.task.create({ data: { organizationId: seed.organization.id,
      agentId: seed.agent.id, runId: seed.run.id, status: 'awaiting_approval' } })
    const approval = await prisma.approvalRequest.create({ data: { organizationId: seed.organization.id,
      teamId: seed.team.id, channelId: seed.channel.id, agentId: seed.agent.id, runId: seed.run.id,
      action: 'tool.invoke', toolName: 'message_send', requesterId: seed.agent.id,
      reason: 'Awaiting a decision', context: {},
      continuationToken: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
    } })
    const input = { organizationId: seed.organization.id, teamId: seed.team.id, runId: seed.run.id,
      cancelledByUserId: seed.user.id, sourceActor: seed.actorContext }
    const notices = () => prisma.message.count({ where: { threadId: seed.thread.id,
      metadata: { path: ['approvalGate', 'approvalId'], equals: approval.id } } })
    if (failure) {
      const failing = prisma.$extends({ query: { $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (model === failure && ['updateMany', 'updateManyAndReturn', 'create'].includes(operation)) {
            throw new Error(`injected ${failure} failure`)
          }
          return query(args)
        },
      } } })
      await assert.rejects(requestRunCancellation(failing as unknown as PrismaClient, input), /injected/)
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })).status, 'waiting_input')
      assert.equal((await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })).status, 'open')
      assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status, 'pending')
      assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status, 'awaiting_approval')
      assert.equal(await notices(), 0)
    } else {
      await prisma.run.update({ where: { id: seed.run.id }, data: { status: 'cancelled', finishedAt: new Date() } })
    }
    const results = await Promise.all([requestRunCancellation(prisma, input), requestRunCancellation(prisma, input)])
    assert.ok(results.every(result => result.kind === 'cancelled'))
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })).status, 'cancelled')
    assert.equal((await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })).status, 'cancelled')
    assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status, 'expired')
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status, 'cancelled')
    assert.equal(await prisma.taskEvent.count({ where: { taskId: task.id, eventType: 'run.cancelled' } }), 1)
    assert.equal(await notices(), 1, 'concurrent retries do not duplicate the cancellation notice')
    assert.equal(results.flatMap(result => result.kind === 'cancelled' ? result.closedCards : []).length, 1)
  })
}
