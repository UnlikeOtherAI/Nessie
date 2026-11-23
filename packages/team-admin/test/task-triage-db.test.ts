import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { setTicketPriority, TICKET_PRIORITY_NOTIFY_TOPIC, triageWritableTasksWhere } from '../src/task-triage.js'
import { seedTaskActivity } from './task-activity-db-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a priority edit rechecks its viewer and revision, emits once, and accepts a reviewed retry', async () => {
  const db = new PrismaClient()
  const seed = await seedTaskActivity(db)
  try {
    const viewer = { organizationId: seed.organizationId, teamId: seed.teamId,
      userId: seed.memberId, isOrganizationAdmin: false }
    const read = async (id: string) => {
      const row = await db.task.findUniqueOrThrow({ where: { id } })
      return { ...row, updatedAt: row.updatedAt.toISOString() }
    }
    const initial = await read(seed.nativeTaskId)
    const write = (priority: 'urgent' | 'low', target = initial, actor = viewer) => setTicketPriority(
      db, actor, target, { priority, expectedRevision: target.updatedAt, expectedPriority: target.priority }, { kind: 'session' })

    assert.deepEqual((await db.task.findMany({ where: triageWritableTasksWhere(viewer),
      select: { id: true } })).map(task => task.id), [seed.nativeTaskId])
    assert.equal(await write('urgent', await read(seed.mirroredTaskId)), 'forbidden')
    assert.equal(await write('urgent', initial, { ...viewer, userId: seed.outsiderId }), 'forbidden')
    assert.equal(await write('urgent', initial, { ...viewer, teamId: randomUUID(), isOrganizationAdmin: true }), 'forbidden')

    const secondViewer = { ...viewer, userId: seed.secondMemberId }
    const outcomes = await Promise.all([write('urgent'), write('low', initial, secondViewer)])
    assert.equal(outcomes.filter(result => result === 'stale').length, 1)
    assert.equal(outcomes.filter(result => typeof result === 'object').length, 1)
    const accepted = await read(initial.id)
    assert.notEqual(accepted.updatedAt, initial.updatedAt)
    const events = { taskId: initial.id, eventType: 'priority_changed' }
    assert.equal(await db.taskEvent.count({ where: events }), 1)
    const intended = accepted.priority === 'urgent' ? 'low' : 'urgent'
    assert.equal(await write(intended), 'stale')
    assert.equal(typeof await write(intended, accepted), 'object')
    assert.equal((await read(initial.id)).priority, intended)
    assert.equal(await db.taskEvent.count({ where: events }), 2)

    const beforeRevocation = await read(initial.id)
    await db.projectMember.deleteMany({ where: { projectId: seed.projectId, userId: viewer.userId } })
    assert.equal(await write('urgent', beforeRevocation), 'forbidden')
    assert.equal(await db.taskEvent.count({ where: events }), 2)
  } finally {
    await db.queueJob.deleteMany({ where: { topic: TICKET_PRIORITY_NOTIFY_TOPIC,
      payload: { path: ['taskId'], equals: seed.nativeTaskId } } })
    await seed.cleanup()
    await db.$disconnect()
  }
})
