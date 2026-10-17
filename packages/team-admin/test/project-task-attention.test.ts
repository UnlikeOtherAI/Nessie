import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

import {
  createProjectTaskAssignmentAttention,
  prepareProjectTaskAssignmentAttention,
  type ProjectTaskAssignmentAudience,
} from '../src/project-task-attention.js'
import { actor, cleanup, mirror, runDatabaseTest, seed } from './board-source-local-worker-fixture.js'

type AlertRow = {
  eventKey: string
  id: string
  kind: 'task_assigned'
  organizationId: string
  projectId: string
  readAt: Date | null
  taskId: string
  userId: string
}

const organizationId = '00000000-0000-4000-8000-000000000001'
const teamId = '00000000-0000-4000-8000-000000000002'
const projectId = '00000000-0000-4000-8000-000000000003'
const taskId = '00000000-0000-4000-8000-000000000004'
const actorUserId = '00000000-0000-4000-8000-000000000005'
const assigneeUserId = '00000000-0000-4000-8000-000000000006'

const makeTransaction = (rows: AlertRow[]) => {
  let outboxWrites = 0
  return {
    $executeRaw: async () => { outboxWrites += 1; return 1 },
    projectMember: { findFirst: async () => ({ id: 'project-grant' }) },
    userAlert: {
      updateMany: async ({ where }: { where: { OR: Array<{ eventKey: { not: string } | null }> } }) => {
        let count = 0
        for (const row of rows) {
          const shouldRetire = where.OR.some((condition) => condition.eventKey === null
            ? row.eventKey === null
            : condition.eventKey.not !== row.eventKey)
          if (row.readAt !== null || !shouldRetire) continue
          row.readAt = new Date()
          count += 1
        }
        return { count }
      },
      upsert: async ({ create, where }: {
        create: Omit<AlertRow, 'id' | 'readAt'>
        where: { userId_eventKey: { eventKey: string; userId: string } }
      }) => {
        const existing = rows.find((row) => row.eventKey === where.userId_eventKey.eventKey
          && row.userId === where.userId_eventKey.userId)
        if (existing) return { id: existing.id }
        const row: AlertRow = { ...create, id: `alert-${rows.length + 1}`, readAt: null }
        rows.push(row)
        return { id: row.id }
      },
    },
    outboxWrites: () => outboxWrites,
  }
}

const makeAudience = (userIds: string[]): ProjectTaskAssignmentAudience => ({
  organizationId,
  teamId,
  consume: async () => new Set(userIds),
})

const input = (eventKey: string, overrides: Partial<{
  actorUserId: string
  assigneeUserId: string | null
  organizationId: string
  projectId: string
  taskId: string
  teamId: string | null
}> = {}) => ({
  actorUserId,
  assigneeUserId,
  eventKey,
  organizationId,
  projectId,
  taskId,
  teamId,
  ...overrides,
})

runDatabaseTest('a newer assignment retires the prior alert while an idempotent retry keeps its row and queue job', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  let assigneeUserId: string | undefined
  let taskId: string | undefined
  t.after(async () => {
    if (assigneeUserId && taskId) {
      const alerts = await prisma.userAlert.findMany({ where: {
        organizationId: s.organizationId, taskId, userId: assigneeUserId, kind: 'task_assigned',
      }, select: { id: true } })
      await prisma.queueJob.deleteMany({ where: {
        idempotencyKey: { in: alerts.map(({ id }) => `attention:${id}`) },
      } })
    }
    await cleanup(prisma, s)
    if (assigneeUserId) await prisma.user.delete({ where: { id: assigneeUserId } })
    await prisma.$disconnect()
  })
  const assignee = await prisma.user.create({ data: { displayName: 'Current teammate', email: `attention-${Date.now()}@example.test` } })
  assigneeUserId = assignee.id
  await prisma.organizationMember.create({ data: { organizationId: s.organizationId, userId: assignee.id } })
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: assignee.id } })
  taskId = (await mirror(prisma, s)).taskId
  const alertInput = (eventKey: string) => input(eventKey, {
    actorUserId: s.userId, assigneeUserId: assignee.id, organizationId: s.organizationId,
    projectId: s.projectId, taskId: taskId!, teamId: s.teamId,
  })

  const writeAttention = async (eventKey: string) => {
    const attention = await prepareProjectTaskAssignmentAttention(prisma, actor(s), assignee.id)
    await prisma.$transaction((tx) => attention(tx, alertInput(eventKey)))
  }
  await writeAttention('task-event-1')
  const first = await prisma.userAlert.findMany({ where: { taskId, userId: assignee.id, kind: 'task_assigned' } })
  assert.equal(first.length, 1)
  assert.equal(first[0]?.readAt, null)
  const firstJobKey = `attention:${first[0]!.id}`
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: firstJobKey, topic: 'attention.dispatch' } }), 1)

  await writeAttention('task-event-1')
  assert.equal(await prisma.userAlert.count({ where: { taskId, userId: assignee.id, kind: 'task_assigned' } }), 1)
  const replayed = await prisma.userAlert.findUniqueOrThrow({ where: { id: first[0]!.id } })
  assert.equal(replayed.readAt, null)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: firstJobKey, topic: 'attention.dispatch' } }), 1)

  await writeAttention('task-event-2')
  const rows = await prisma.userAlert.findMany({ where: { taskId, userId: assignee.id, kind: 'task_assigned' } })
  assert.equal(rows.length, 2)
  assert.notEqual(rows.find(({ eventKey }) => eventKey === 'task-event-1')?.readAt, null)
  const current = rows.find(({ eventKey }) => eventKey === 'task-event-2')
  assert.ok(current)
  assert.equal(current.readAt, null)
  assert.equal(await prisma.queueJob.count({ where: {
    idempotencyKey: { in: rows.map(({ id }) => `attention:${id}`) }, topic: 'attention.dispatch',
  } }), 2)

  await prisma.project.update({ where: { id: s.projectId }, data: { visibility: 'protected' } })
  await writeAttention('task-event-protected')
  assert.equal(await prisma.userAlert.count({ where: {
    taskId, userId: assignee.id, kind: 'task_assigned', eventKey: 'task-event-protected',
  } }), 0)
  assert.notEqual((await prisma.userAlert.findUniqueOrThrow({ where: { id: current!.id } })).readAt, null)

  await prisma.project.update({ where: { id: s.projectId }, data: { visibility: 'public' } })
  const rollbackAttention = await prepareProjectTaskAssignmentAttention(prisma, actor(s), assignee.id)
  await assert.rejects(prisma.$transaction(async (tx) => {
    await rollbackAttention(tx, alertInput('task-event-rollback'))
    throw new Error('force task transaction rollback')
  }), /force task transaction rollback/)
  assert.equal(await prisma.userAlert.count({ where: { taskId, userId: assignee.id, kind: 'task_assigned' } }), 2)
  assert.equal(await prisma.queueJob.count({ where: {
    idempotencyKey: { in: rows.map(({ id }) => `attention:${id}`) }, topic: 'attention.dispatch',
  } }), 2)
  assert.equal((await prisma.userAlert.findUniqueOrThrow({ where: { id: first[0]!.id } })).readAt?.getTime(),
    rows.find(({ eventKey }) => eventKey === 'task-event-1')?.readAt?.getTime())
})

test('a self-assignment still retires the previous alert without preparing a roster', async () => {
  const rows: AlertRow[] = [{
    eventKey: 'task-event-1',
    id: 'alert-1',
    kind: 'task_assigned',
    organizationId,
    projectId,
    readAt: null,
    taskId,
    userId: actorUserId,
  }]
  const tx = makeTransaction(rows)
  const attention = createProjectTaskAssignmentAttention(null)

  await attention(tx as never, input('task-event-2', {
    actorUserId,
    assigneeUserId: actorUserId,
  }))

  assert.notEqual(rows[0]?.readAt, null)
  assert.equal(tx.outboxWrites(), 0)
})

test('a recipient outside the prepared team is never notified', async () => {
  const rows: AlertRow[] = []
  const tx = makeTransaction(rows)
  const attention = createProjectTaskAssignmentAttention(makeAudience([]))

  await attention(tx as never, input('task-event-1'))

  assert.deepEqual(rows, [])
  assert.equal(tx.outboxWrites(), 0)
})
