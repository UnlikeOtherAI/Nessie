import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { activateTicketGoal, assignProjectTask, initialGoalBudget, recordTaskEvent, ticketStartSnapshot }
  from '@nessie/team-admin'
import { drainTicketJobs, move, newTask, seedTicketWork, SESSION } from './ticket-work-fixture.js'

export const setup = async (t: TestContext, manual = false, extraColumns = false, machineAccess = false) => {
  const db = new PrismaClient()
  const s = await seedTicketWork(db, { machineAccess })
  t.after(async () => { await s.cleanup(); await db.$disconnect() })
  const { organizationId, projectId, teamId, editorId: userId, triggerId, agentId, actorContext } = s
  const rule = await db.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  await db.agentTrigger.update({ where: { id: triggerId }, data: { config: {
    ...(rule.config as Prisma.InputJsonObject), endOn: [{ category: 'done' }],
    admission: manual ? 'manual' : 'assignment_and_column', onAssignment: false, pickup: null,
    ...(manual ? {} : { combinedColumnIds: [s.columns.inProgress,
      ...(extraColumns ? [s.columns.review, s.columns.backlog] : [])] }),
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
  const request = async (taskId: string, by = userId) => db.$transaction(async tx => {
    const snapshot = await ticketStartSnapshot(tx, { organizationId, projectId, teamId, userId: by,
      triggerId, agentId, taskId })
    assert.ok(snapshot)
    const { digest, assignmentRevision, launchRevision } = snapshot
    await recordTaskEvent(tx, { taskId, eventType: 'work_start_confirmed', payload: {
      digest, assignmentRevision, launchRevision, startGeneration: snapshot.startGeneration,
      triggerId, assigneeAgentId: agentId,
      origin: SESSION, by, confirmationHash: 'a'.repeat(64),
    } })
  })
  return { db, s, assign, enter, request, task: async () => (await newTask(db, s)).id,
    replay: () => drainTicketJobs(db, s, new Set()),
    count: (taskId?: string) => db.agentTicketWork.count({ where: { triggerId, taskId } }) }
}

export const combinedWork = async (t: TestContext, extraColumns = false, machineAccess = false) => {
  const fixture = await setup(t, false, extraColumns, machineAccess)
  const { db, s, task, assign, enter, replay } = fixture
  const id = await task()
  await assign(id)
  await enter(id)
  await replay()
  const work = await db.agentTicketWork.findFirstOrThrow({ where: { taskId: id } })
  assert.equal(work.status, 'active')
  const delivery = async () => {
    const ticket = await db.task.findUniqueOrThrow({ where: { id } })
    assert.ok(ticket.columnEventId)
    return db.agentTriggerDelivery.findFirst({ where: { triggerId: s.triggerId,
      payload: { path: ['taskEventId'], equals: ticket.columnEventId } } })
  }
  const goal = async () => {
    const run = await db.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
    if (!run.goalBudgetState) await db.run.update({ where: { id: run.id },
      data: { goalBudgetState: initialGoalBudget() as Prisma.InputJsonObject } })
    return activateTicketGoal(db, s.actorContext, work.id, { schemaVersion: 1, objective: 'Check the plan',
      criteria: [{ id: 'plan', requirement: 'Optional details', required: false }] })
  }
  return { ...fixture, work, id, goal, delivery }
}
