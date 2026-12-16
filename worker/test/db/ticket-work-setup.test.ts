import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { assignProjectTask, recordTaskEvent, ticketStartSnapshot } from '@nessie/team-admin'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, move, newTask, seedTicketWork, SESSION } from './ticket-work-fixture.js'

const setup = async (t: TestContext, manual = false) => {
  const db = new PrismaClient()
  const s = await seedTicketWork(db)
  t.after(async () => { await s.cleanup(); await db.$disconnect() })
  const { organizationId, projectId, teamId, editorId: userId, triggerId, agentId, actorContext } = s
  const rule = await db.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  await db.agentTrigger.update({ where: { id: triggerId }, data: { config: {
    ...(rule.config as Prisma.InputJsonObject), endOn: [{ category: 'done' }],
    admission: manual ? 'manual' : 'assignment_and_column', onAssignment: !manual,
    pickup: manual ? null : { columnIds: [s.columns.inProgress], assignOnPickup: false },
  } } })
  const assign = async (taskId: string, assigneeAgentId: string | null = agentId, origin = SESSION) => {
    const result = await assignProjectTask(db, { organizationId, taskId, actorContext, assigneeAgentId, origin })
    assert.ok(!('error' in result), JSON.stringify(result))
  }
  const enter = async (taskId: string, agent = false) => {
    const result = await move(db, s, taskId, s.columns.inProgress,
      agent ? { kind: 'agent', agentId, runId: randomUUID() } : SESSION)
    assert.ok(!('error' in result), JSON.stringify(result))
  }
  const request = async (taskId: string) => db.$transaction(async tx => {
    const snapshot = await ticketStartSnapshot(tx, { organizationId, projectId, teamId, userId,
      triggerId, agentId, taskId })
    assert.ok(snapshot)
    const { digest, assignmentRevision, launchRevision } = snapshot
    await recordTaskEvent(tx, { taskId, eventType: 'work_start_requested', payload: {
      digest, assignmentRevision, launchRevision, triggerId, assigneeAgentId: agentId,
      origin: SESSION, by: userId, confirmationHash: 'a'.repeat(64),
    } })
  })
  return { db, s, assign, enter, request, task: async () => (await newTask(db, s)).id,
    replay: () => drainTicketJobs(db, s, new Set()),
    count: (taskId?: string) => db.agentTicketWork.count({ where: { triggerId, taskId } }) }
}

runDatabaseTest('Configure without starting, then admit one ticket — manual work and replay', async t => {
  const { db, assign, enter, task, request, replay, count } = await setup(t, true)
  const approved = await task()
  await assign(approved)
  await enter(approved, true)
  await replay()
  assert.equal(await count(), 0)
  await request(approved)
  const stale = await task()
  await assign(stale)
  await request(stale)
  await db.task.update({ where: { id: stale }, data: { purpose: 'Changed after confirmation' } })
  await replay()
  await replay()
  assert.equal(await count(approved), 1)
  assert.equal(await count(stale), 0)
})

runDatabaseTest('Configure without starting, then admit one ticket — both orders, one writer per ticket', async t => {
  const { db, s, task, assign, enter, replay, count } = await setup(t)
  const a = await task()
  const b = await task()
  await assign(a)
  await enter(b)
  await replay()
  assert.equal(await count(), 0)
  await enter(a)
  await assign(b)
  await replay()
  await replay()
  assert.equal(await count(a), 1)
  assert.equal(await count(b), 1)
  await assign(a, null)
  await move(db, s, b, s.columns.done)
  await replay()
  const states = await db.agentTicketWork.findMany({ where: { triggerId: s.triggerId }, select: { status: true } })
  assert.deepEqual(states.map(row => row.status).sort(), ['cancelled', 'done'])
})

runDatabaseTest('Reject stale or borrowed authority — move out and back, epic, agent move, changed rule', async t => {
  const { db, s, task, assign, enter, replay, count } = await setup(t)
  const a = await task()
  await assign(a)
  await enter(a)
  await move(db, s, a, s.columns.review)
  await enter(a, true)
  const b = await task()
  await enter(b, true)
  await assign(b)
  const c = await task()
  await enter(c)
  await assign(c)
  await assign(c, null)
  await assign(c)
  const d = await task()
  const type = await db.taskType.create({ data: { organizationId: s.organizationId, projectId: s.projectId,
    boardId: s.boardId, name: 'Epic', normalizedName: 'epic', role: 'epic', icon: 'epic', position: 0 } })
  await db.task.update({ where: { id: d }, data: { typeId: type.id } })
  await enter(d)
  await assign(d)
  const promoted = await task()
  await assign(promoted)
  await enter(promoted)
  await db.task.update({ where: { id: promoted }, data: { typeId: type.id } })
  await replay()
  assert.equal(await count(), 0)
  const changed = await task()
  await assign(changed)
  await enter(changed)
  await db.agentTrigger.update({ where: { id: s.triggerId }, data: { enabled: false } })
  await db.agentTrigger.update({ where: { id: s.triggerId }, data: { enabled: true } })
  await replay()
  assert.equal(await count(), 0)
})

runDatabaseTest('Reject stale or borrowed authority — changing to a legacy rule cannot adopt an old move', async t => {
  const { db, s, task, enter, replay, count } = await setup(t)
  const id = await task()
  await enter(id)
  const rule = await db.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  await db.agentTrigger.update({ where: { id: s.triggerId }, data: {
    config: { ...(rule.config as Prisma.InputJsonObject), admission: 'legacy', onAssignment: false },
  } })
  await replay()
  assert.equal(await count(), 0)
  const fresh = await task()
  await enter(fresh)
  await replay()
  assert.equal(await count(fresh), 1)
})
