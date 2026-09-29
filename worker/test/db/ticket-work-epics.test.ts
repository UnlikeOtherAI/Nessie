import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'
import { TRIGGER_TICKET_DISPATCH_TOPIC, TriggerTicketDispatchJobPayloadSchema } from '@nessie/schemas'
import { createProjectTask, transitionProjectTask } from '@nessie/team-admin'

import { createTicketWorkSeam } from '../../src/control/ticket-work.js'
import type { TicketWorkSeam } from '../../src/control/ticket-work-seam.js'
import { dispatchTicketEvent } from '../../src/control/ticket-trigger-dispatch.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, move, newTask, seedTicketWork, SESSION, type TicketWorkSeed } from './ticket-work-fixture.js'

// An epic starts no work (docs/standards/ticket-work.md → "Only a board
// editor's own move starts work", `epic_ticket`): its tickets are the work.
// So no door hands one to a trigger's agent, and a ticket that became an
// epic after its pickup was decided is refused where the start takes its
// lock — the dispatcher's own decision is the ticket-trigger-dispatch suite's.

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

runDatabaseTest('an epic is handed to no agent by a move, a transition or a create into a start-work column', async (t) => {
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

  // A board editor's drag: the mover takes an unassigned ticket, as ever, and no agent does.
  const dragged = await epic('Payments revamp')
  assert.ok(!('error' in await move(prisma, s, dragged.id, s.columns.inProgress)))
  assert.deepEqual(await assignees(prisma, dragged.id), [null, s.editorId, 'in_progress'])
  // The dialog's status select: a transition into In progress.
  const transitioned = await epic('Search revamp')
  await transitionProjectTask(prisma, {
    taskId: transitioned.id, organizationId: s.organizationId, status: 'in_progress', actorId: s.editorId, origin: SESSION,
  })
  assert.deepEqual(await assignees(prisma, transitioned.id), [null, null, 'in_progress'])

  // A board whose first column starts work: a create straight into it.
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  await prisma.agentTrigger.update({
    where: { id: s.triggerId },
    data: {
      config: {
        ...(trigger.config as Record<string, unknown>),
        pickup: { columnIds: [s.columns.backlog], assignOnPickup: true },
      },
    },
  })
  const createdInto = await epic('Onboarding revamp')
  assert.deepEqual(await assignees(prisma, createdInto.id), [null, null, 'inbox'])
  // The same create of an ordinary ticket is handed to the agent: the rule is the epic's alone.
  const plain = await newTask(prisma, s, { title: 'Fix login redirect' })
  assert.deepEqual(await assignees(prisma, plain.id), [s.agentId, null, 'assigned'])

  await drainTicketJobs(prisma, s, new Set())
  assert.equal(
    await prisma.agentTicketWork.count({ where: { taskId: { in: [dragged.id, transitioned.id, createdInto.id] } } }),
    0,
    'no epic started work',
  )
  assert.equal(await prisma.agentTicketWork.count({ where: { taskId: plain.id } }), 1)
})

runDatabaseTest('a ticket made an epic after its pickup was decided starts nothing, and says so', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const epicType = await epicTypeOn(prisma, s)
  const task = await newTask(prisma, s)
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
  assert.deepEqual([delivery.status, delivery.source, delivery.errorMessage], ['skipped', 'pickup', 'epic_ticket'])
  assert.equal(await prisma.agentTicketWork.count({ where: { taskId: task.id } }), 0)
  assert.equal(await prisma.run.count({ where: { agentId: s.agentId } }), 0)
})
