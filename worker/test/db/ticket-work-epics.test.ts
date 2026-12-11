import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { TRIGGER_TICKET_DISPATCH_TOPIC, TriggerTicketDispatchJobPayloadSchema } from '@nessie/schemas'
import {
  assignProjectTask, createProjectTask, getProjectTask, loadTaskTicketWork,
  moveProjectTaskToColumn, searchProjectTasks, transitionProjectTask,
} from '@nessie/team-admin'

import { createTicketWorkSeam } from '../../src/control/ticket-work.js'
import type { TicketWorkSeam } from '../../src/control/ticket-work-seam.js'
import { dispatchTicketEvent } from '../../src/control/ticket-trigger-dispatch.js'
import { ticketEpicLines } from '../../src/run/pa-tools/ticket-hierarchy-lines.js'
import { resolveTicketMember } from '../../src/run/pa-tools/ticket-member.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs, move, newTask, seedTicketWork, SESSION, ticketWorkToolContext, type TicketWorkSeed,
} from './ticket-work-fixture.js'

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

runDatabaseTest('ticketEpicLines keeps a private room\'s child ticket for its reader while ticket_search hides it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const epicType = await epicTypeOn(prisma, s)
  const epic = await newTask(prisma, s, { title: 'Private room epic' })
  await prisma.task.update({ where: { id: epic.id }, data: { typeId: epicType.id } })
  const privateRoom = await prisma.channel.create({
    data: { organizationId: s.organizationId, teamId: s.teamId, projectId: s.projectId,
      label: 'Private planning', slug: `private-${randomUUID()}`, visibility: 'private',
      members: { create: [{ userId: s.editorId }] } },
  })
  const privateRun = await prisma.run.create({
    data: { agentId: s.agentId, threadId: (await prisma.thread.create({ data: { channelId: privateRoom.id } })).id,
      status: 'completed' },
  })
  const child = await newTask(prisma, s, { title: 'Child from private planning' })
  await prisma.task.update({ where: { id: child.id }, data: { parentTaskId: epic.id, runId: privateRun.id } })
  const work = await prisma.agentTicketWork.create({
    data: { agentId: s.agentId, organizationId: s.organizationId, projectId: s.projectId, taskId: epic.id,
      triggerId: s.triggerId, threadId: (await prisma.thread.create({ data: { channelId: s.channelId } })).id,
      startedByUserId: s.editorId, status: 'active' },
  })
  const context = ticketWorkToolContext(prisma, s, work)
  const member = await resolveTicketMember(context)
  const record = await getProjectTask(prisma, epic.id, s.organizationId)
  assert.ok(record)
  const lines = await ticketEpicLines(context, member, record)
  assert.match(lines.join('\n'), /Tickets in this epic: 0 of 1 done/)
  assert.match(lines.join('\n'), new RegExp(`ticketId=${child.id}`))
  const searched = await searchProjectTasks(prisma, s.organizationId, { parentTaskId: epic.id }, {
    projectIds: [s.projectId], teamId: s.teamId, isReadable: async () => true,
  })
  assert.deepEqual(searched.data, [], 'the search-safe admission hides a private room\'s child ticket')
})

runDatabaseTest('cross-board pickup uses the destination type for assignment and worker dispatch', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { organizationId, projectId, actorContext } = s
  const source = await prisma.board.create({ data: { organizationId, projectId, name: 'Intake', position: 1 } })
  await prisma.boardColumn.create({ data: { organizationId, boardId: source.id, category: 'review',
    name: 'Review', position: 0 } })
  const type = (boardId: string, name: string) => prisma.taskType.create({ data: {
    organizationId, projectId, boardId, name, normalizedName: name.toLowerCase(), icon: 'bug', position: 0,
  } })
  const sourceBug = await type(source.id, 'Bug')
  const destinationBug = await type(s.boardId, 'Bug')
  const sourceFeature = await type(source.id, 'Feature')
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  await prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { config: {
    ...(trigger.config as object), typeIds: [destinationBug.id],
  } } })

  const ticket = (title: string, typeId: string) => prisma.task.create({ data: {
    organizationId, projectId, boardId: source.id, typeId, title, status: 'review',
  } })
  const moveInput = (taskId: string) => ({ organizationId, taskId, columnId: s.columns.inProgress,
    actorContext, actorId: s.editorId, origin: SESSION })
  const eligible = await ticket('Fix import', sourceBug.id)
  const other = await ticket('Add export', sourceFeature.id)
  for (const id of [eligible.id, other.id]) {
    const moved = await moveProjectTaskToColumn(prisma, moveInput(id))
    assert.ok(!('error' in moved), JSON.stringify(moved))
    assert.equal(moved.boardId, s.boardId)
  }
  const stored = await prisma.task.findUniqueOrThrow({ where: { id: eligible.id } })
  assert.equal(stored.typeId, destinationBug.id)
  assert.deepEqual(await assignees(prisma, eligible.id), [s.agentId, null, 'in_progress'])
  const feature = await prisma.taskType.findUniqueOrThrow({ where: {
    boardId_normalizedName: { boardId: s.boardId, normalizedName: 'feature' },
  } })
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: other.id } })).typeId, feature.id)
  assert.deepEqual(await assignees(prisma, other.id), [null, s.editorId, 'in_progress'])

  // Replay the persisted column entry through the same dispatcher as the first delivery.
  await drainTicketJobs(prisma, s, new Set())
  await drainTicketJobs(prisma, s, new Set())
  assert.equal(await prisma.agentTicketWork.count({ where: { taskId: other.id } }), 0)
  const works = await prisma.agentTicketWork.findMany({ where: { taskId: eligible.id } })
  assert.equal(works.length, 1)
  const [work] = works
  assert.ok(work)
  const entered = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: eligible.id, eventType: 'column_entered' } })
  assert.equal(work.startedByEventId, entered.id)
  assert.equal(await prisma.run.count({ where: { threadId: work.threadId, agentId: s.agentId } }), 1)
  assert.equal(await prisma.message.count({ where: { threadId: work.threadId, role: 'system',
    metadata: { path: ['ticketWorkKickoff', 'workId'], equals: work.id } } }), 1)

  const claimed = await ticket('Already under investigation', sourceBug.id)
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.outsiderId } })
  // The write-back check is between the move's first read and its transaction.
  // Commit the competing assignment there, so the order is independent of timing.
  const moved = await moveProjectTaskToColumn(prisma, moveInput(claimed.id), { apply: async () => {
    const assigned = await assignProjectTask(prisma, { organizationId, actorContext, taskId: claimed.id,
      assigneeUserId: s.outsiderId, origin: SESSION })
    assert.ok(!('error' in assigned), JSON.stringify(assigned))
    return null
  } })
  assert.ok(!('error' in moved), JSON.stringify(moved))
  assert.deepEqual(await assignees(prisma, claimed.id), [null, s.outsiderId, 'in_progress'])
  assert.equal(await prisma.taskEvent.count({ where: { taskId: claimed.id, eventType: 'assigned' } }), 1)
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
