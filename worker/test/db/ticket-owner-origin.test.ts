import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { seedTicketWork, newTask } from './ticket-work-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('ticket work source is immutable, including legacy null, while its history remains writable', async () => {
  const prisma = new PrismaClient()
  const fixture = await seedTicketWork(prisma)
  try {
    const thread = await prisma.thread.create({ data: { channelId: fixture.channelId } })
    const origin = { userId: fixture.editorId, organizationId: fixture.organizationId, teamId: fixture.teamId }
    for (const ownerOrigin of [origin, undefined]) {
      const task = await newTask(prisma, fixture)
      const work = await prisma.agentTicketWork.create({ data: { ownerOrigin,
        agentId: fixture.agentId, organizationId: fixture.organizationId, taskId: task.id,
        projectId: fixture.projectId, threadId: thread.id, triggerId: fixture.triggerId, status: 'active' } })
      await assert.rejects(prisma.agentTicketWork.update({ where: { id: work.id },
        data: { ownerOrigin: { ...origin, userId: fixture.outsiderId } } }))
      const preserved = await prisma.agentTicketWork.update({ where: { id: work.id }, data: { costUsd: 0.25 } })
      assert.deepEqual(preserved.ownerOrigin, ownerOrigin ?? null)
      assert.equal(Number(preserved.costUsd), 0.25)
    }
  } finally {
    await fixture.cleanup()
    await prisma.$disconnect()
  }
})

databaseTest('reminder source is immutable, including unknown legacy origins, without freezing delivery state', async () => {
  const prisma = new PrismaClient()
  const fixture = await seedTicketWork(prisma)
  try {
    const thread = await prisma.thread.create({ data: { channelId: fixture.channelId } })
    for (const authorizationOrigin of [{ kind: 'machine', purpose: 'agent.reminder' }, undefined]) {
      const reminder = await prisma.agentReminder.create({ data: {
        agentId: fixture.agentId, threadId: thread.id, dueAt: new Date(), note: 'Check the existing task',
        authorizationOrigin,
      } })
      await assert.rejects(prisma.agentReminder.update({ where: { id: reminder.id },
        data: { authorizationOrigin: { kind: 'machine', purpose: 'agent.reminder', replaced: true } } }))
      const preserved = await prisma.agentReminder.update({ where: { id: reminder.id },
        data: { status: 'fired', firedAt: new Date() } })
      assert.deepEqual(preserved.authorizationOrigin, authorizationOrigin ?? null)
      assert.equal(preserved.status, 'fired')
    }
  } finally {
    await fixture.cleanup()
    await prisma.$disconnect()
  }
})
