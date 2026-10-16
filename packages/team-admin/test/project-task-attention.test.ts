import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createProjectTaskAssignmentAttention,
  type ProjectTaskAssignmentAudience,
} from '../src/project-task-attention.js'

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
      updateMany: async ({ where }: { where: { eventKey: { not: string } | null } }) => {
        const oldKey = where.eventKey && 'not' in where.eventKey ? where.eventKey.not : null
        let count = 0
        for (const row of rows) {
          if (row.readAt !== null || row.eventKey === oldKey) continue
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

test('a newer assignment retires the prior alert while an idempotent retry keeps its row', async () => {
  const rows: AlertRow[] = []
  const tx = makeTransaction(rows)
  const attention = createProjectTaskAssignmentAttention(makeAudience([assigneeUserId]))

  await attention(tx as never, input('task-event-1'))
  await attention(tx as never, input('task-event-1'))
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.readAt, null)
  assert.equal(tx.outboxWrites(), 1)

  await attention(tx as never, input('task-event-2'))
  assert.equal(rows.length, 2)
  assert.notEqual(rows[0]?.readAt, null)
  assert.equal(rows[1]?.readAt, null)
  assert.equal(tx.outboxWrites(), 2)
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
