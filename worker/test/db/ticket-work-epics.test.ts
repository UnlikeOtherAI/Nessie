import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { TRIGGER_TICKET_DISPATCH_TOPIC, TriggerTicketDispatchJobPayloadSchema } from '@nessie/schemas'
import { assignProjectTask, createProjectTask, loadTaskTicketWork, transitionProjectTask } from '@nessie/team-admin'

import { createTicketWorkSeam } from '../../src/control/ticket-work.js'
import type { TicketWorkSeam } from '../../src/control/ticket-work-seam.js'
import { dispatchTicketEvent } from '../../src/control/ticket-trigger-dispatch.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, move, newTask, seedTicketWork, SESSION, type TicketWorkSeed } from './ticket-work-fixture.js'

const epicTypeOn = (prisma: PrismaClient, s: TicketWorkSeed) => prisma.taskType.create({
  data: {
    organizationId: s.organizationId, projectId: s.projectId, boardId: s.boardId,
    name: 'Epic', normalizedName: 'epic', role: 'epic', icon: 'epic', position: 0,
  },
})

const assignees = async (prisma: PrismaClient, taskId: string) => {
  const row = await prisma.task.findUniqueOrThrow({
    where: { id: taskId },
    select: { assigneeAgentId: true, assigneeUserId: true, status: true },
  })
  return [row.assigneeAgentId, row.assigneeUserId, row.status]
}

runDatabaseTest('every ticket type, including epics, can start work through moves, transitions and creation', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const epicType = await epicTypeOn(prisma, s)
  const epic = async (title: string) => {
    const created = await createProjectTask(prisma, {
      actorContext: s.actorContext, organizationId: s.organizationId, createdByUserId: s.editorId,
      projectId: s.projectId, title, typeId: epicType.id, origin: SESSION,
    })
    assert.ok(!('error' in created), JSON.stringify(created))
    return created
  }

  // Epics use the same configured workflow as every other ticket type.
  const dragged = await epic('Payments revamp')
  assert.ok(!('error' in await move(prisma, s, dragged.id, s.columns.inProgress)))
  assert.deepEqual(await assignees(prisma, dragged.id), [s.agentId, null, 'in_progress'])
  // The dialog's status select: a transition into In progress.
  const transitioned = await epic('Search revamp')
  await transitionProjectTask(prisma, {
    taskId: transitioned.id, organizationId: s.organizationId, status: 'in_progress', actorId: s.editorId, origin: SESSION,
  })
  assert.deepEqual(await assignees(prisma, transitioned.id), [s.agentId, null, 'in_progress'])

  const seen = new Set<string>()
  await drainTicketJobs(prisma, s, seen)

  // A board whose first column starts work: a create straight into it.
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  await prisma.agentTrigger.update({
    where: { id: s.triggerId },
    data: {
      config: {
        ...(trigger.config as Record<string, unknown>),
        pickup: { columnIds: [s.columns.backlog], assignOnPickup: true },
        endOn: [{ category: 'done' }],
      },
    },
  })
  const createdInto = await epic('Onboarding revamp')
  assert.deepEqual(await assignees(prisma, createdInto.id), [s.agentId, null, 'assigned'])
  // Untyped tickets also qualify when no type filter is configured.
  const plain = await newTask(prisma, s, { title: 'Fix login redirect' })
  assert.deepEqual(await assignees(prisma, plain.id), [s.agentId, null, 'assigned'])

  await drainTicketJobs(prisma, s, seen)
  assert.equal(
    await prisma.agentTicketWork.count({ where: { taskId: { in: [dragged.id, transitioned.id, createdInto.id] } } }),
    3,
    'each epic started work',
  )
  assert.equal(await prisma.agentTicketWork.count({ where: { taskId: plain.id } }), 1)
})

runDatabaseTest('a type filter is rechecked under the ticket lock before starting work', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const epicType = await epicTypeOn(prisma, s)
  const bugType = await prisma.taskType.create({
    data: { organizationId: s.organizationId, projectId: s.projectId, boardId: s.boardId,
      name: 'Bug', normalizedName: 'bug', role: 'standard', icon: 'bug', position: 1 },
  })
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  await prisma.agentTrigger.update({
    where: { id: s.triggerId }, data: { config: { ...(trigger.config as object), typeIds: [bugType.id] } },
  })
  const task = await newTask(prisma, s)
  await prisma.task.update({ where: { id: task.id }, data: { typeId: bugType.id } })
  assert.ok(!('error' in await move(prisma, s, task.id, s.columns.inProgress)))

  // The dispatcher decides on an ordinary ticket; before the start takes the
  // ticket's work lock, another write has made it an epic.
  const real = createTicketWorkSeam(prisma)
  const seam: TicketWorkSeam = {
    startTicketWork: async (tx, input) => {
      await tx.task.update({ where: { id: input.task.id }, data: { typeId: epicType.id } })
      return real.startTicketWork(tx, input)
    },
    wakeTicketWork: real.wakeTicketWork,
  }
  const entered = await prisma.taskEvent.findFirstOrThrow({
    where: { taskId: task.id, eventType: 'column_entered' },
    orderBy: { createdAt: 'desc' },
  })
  const job = await prisma.queueJob.findFirstOrThrow({
    where: { topic: TRIGGER_TICKET_DISPATCH_TOPIC, idempotencyKey: `${TRIGGER_TICKET_DISPATCH_TOPIC}:${entered.id}` },
  })
  await dispatchTicketEvent(prisma, TriggerTicketDispatchJobPayloadSchema.parse(job.payload), { seam })

  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `ticket:${s.triggerId}:${entered.id}` } },
  })
  assert.deepEqual([delivery.status, delivery.source, delivery.errorMessage], ['skipped', 'pickup', 'no_longer_applies'])
  assert.equal(await prisma.agentTicketWork.count({ where: { taskId: task.id } }), 0)
  assert.equal(await prisma.run.count({ where: { agentId: s.agentId } }), 0)
})

runDatabaseTest('assignment starts work without a pickup column and reassignment cancels the former work', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  await prisma.agentTrigger.update({
    where: { id: s.triggerId }, data: { config: {
      ...(trigger.config as object), onAssignment: true, pickup: null,
      endOn: [{ category: 'done' }],
    } },
  })
  const task = await newTask(prisma, s)
  const assign = (agentId: string | null) => assignProjectTask(prisma, {
    actorContext: s.actorContext, organizationId: s.organizationId, taskId: task.id,
    assigneeAgentId: agentId, origin: SESSION,
  })
  assert.ok(!('error' in await assign(s.agentId)))
  const seen = new Set<string>()
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id } })
  assert.equal(work.status, 'active')
  assert.equal(work.executorId, null, 'work starts without pinning a machine')
  assert.ok(!('error' in await assign(null)))
  assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'cancelled')
  // Assignment then immediate removal: even an outstanding pickup event cannot start the old agent.
  await assign(s.agentId)
  await assign(null)
  await drainTicketJobs(prisma, s, seen)
  assert.equal(await prisma.agentTicketWork.count({ where: { taskId: task.id, status: 'active' } }), 0)
})

runDatabaseTest('a skipped API pickup recovers once through the board editor’s assignment', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  await prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { config: {
    ...(trigger.config as object), onAssignment: true, endOn: [{ category: 'done' }],
  } } })
  const task = await newTask(prisma, s)
  assert.ok(!('error' in await move(prisma, s, task.id, s.columns.inProgress, { kind: 'token', keyId: randomUUID() })))
  const seen = new Set<string>()
  await drainTicketJobs(prisma, s, seen)
  const readWork = () => loadTaskTicketWork(prisma, { organizationId: s.organizationId,
    teamId: s.teamId, viewerUserId: s.editorId, taskId: task.id })
  const skipped = await readWork()
  assert.deepEqual(skipped.records, [])
  assert.equal(skipped.lastSkip?.reason, 'token_origin')
  const agentId = skipped.lastSkip?.assignmentAgentId
  assert.equal(agentId, s.agentId)
  assert.ok(agentId)
  assert.ok(!('error' in await assignProjectTask(prisma, { actorContext: s.actorContext,
    organizationId: s.organizationId, taskId: task.id, assigneeAgentId: agentId, origin: SESSION })))
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id } })
  assert.equal(work.agentId, s.agentId)
  assert.equal(work.startedByUserId, s.editorId)
  assert.equal(work.status, 'active')
  assert.equal((await readWork()).lastSkip, null)
  await drainTicketJobs(prisma, s, new Set())
  assert.equal(await prisma.agentTicketWork.count({ where: { taskId: task.id } }), 1)
  assert.equal(await prisma.run.count({ where: { threadId: work.threadId, agentId: s.agentId } }), 1)
  assert.equal(await prisma.message.count({ where: { threadId: work.threadId, role: 'system',
    metadata: { path: ['ticketWorkKickoff', 'workId'], equals: work.id } } }), 1)
})
