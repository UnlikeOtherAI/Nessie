import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  RunExecuteJobPayloadSchema,
  TicketChangedStoredConfigSchema,
  TRIGGER_TICKET_DISPATCH_TOPIC,
  TriggerTicketDispatchJobPayloadSchema,
  type TaskEventOrigin,
} from '@nessie/schemas'
import { createProjectTask, moveProjectTaskToColumn } from '@nessie/team-admin'

import {
  seedStandingPolicyWorld,
  type StandingPolicyWorld,
} from '../../../packages/team-admin/test/standing-policy-fixture.js'
import { dispatchTicketEvent } from '../../src/control/ticket-trigger-dispatch.js'
import { createTicketWorkSeam } from '../../src/control/ticket-work.js'
import { bindTicketWorkMachine } from '../../src/run/execute/ticket-work-setup.js'
import { runDatabaseTest } from './support.js'
import { clearBindings } from '../../../packages/team-admin/test/standing-policy-binding-fixture.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'

// Ticket dispatch starts work independently of historical machine policies.
// Computers is resolved when the run begins, and session teardown stays scoped.

const SESSION: TaskEventOrigin = { kind: 'session' }

type World = StandingPolicyWorld & { minis: string; studio: string; policyId: string }

const withWorld = async (run: (world: World, prisma: PrismaClient) => Promise<void>) => {
  // Three concurrent pickups consume the entire pool: each must read on its own transaction connection.
  const url = new URL(process.env['DATABASE_URL']!)
  url.searchParams.set('connection_limit', '3')
  const prisma = new PrismaClient({ datasourceUrl: url.toString() })
  const world = await seedStandingPolicyWorld(prisma)
  try {
    const minis = await world.machine({ label: 'Minis' })
    const studio = await world.machine({ label: 'Studio' })
    const prepared = await world.prepare({ executorIds: [minis, studio] })
    await world.confirm(prepared)
    await run({ ...world, minis, policyId: prepared.policyId, studio }, prisma)
  } finally {
    await prisma.$executeRaw(Prisma.sql`
      DELETE FROM queue_jobs WHERE payload->>'organizationId' = ${world.organizationId}
         OR payload->'actorContext'->'tenant'->>'organizationId' = ${world.organizationId}`)
    await clearBindings(prisma, world)
    try { await world.cleanup() } finally { await prisma.$disconnect() }
  }
}

/** A ticket in the backlog, created and moved by the colleague, a board editor. */
const ticket = async (prisma: PrismaClient, world: World, title: string) => {
  const created = await createProjectTask(prisma, {
    actorContext: world.contextFor(world.colleagueId),
    createdByUserId: world.colleagueId,
    organizationId: world.organizationId,
    origin: SESSION,
    projectId: world.projectId,
    title,
  })
  if ('error' in created) throw new Error(created.error)
  return created.id
}

const moveTo = (prisma: PrismaClient, world: World, taskId: string, columnId: string) =>
  moveProjectTaskToColumn(prisma, {
    actorId: world.colleagueId, columnId, organizationId: world.organizationId, origin: SESSION, taskId,
  })

/** Run every dispatch job the moves enqueued and this suite has not run yet. */
const drain = async (prisma: PrismaClient, world: World, seen: Set<string>, concurrently = false) => {
  const jobs = (await prisma.queueJob.findMany({
    where: { payload: { path: ['organizationId'], equals: world.organizationId }, topic: TRIGGER_TICKET_DISPATCH_TOPIC },
    orderBy: { enqueuedAt: 'asc' },
  })).filter((job) => !seen.has(job.id))
  for (const job of jobs) seen.add(job.id)
  const run = (job: (typeof jobs)[number]) =>
    dispatchTicketEvent(prisma, TriggerTicketDispatchJobPayloadSchema.parse(job.payload),
      { humanAuthorityAdmission: localFixtureAdmission(prisma) })
  if (concurrently) await Promise.all(jobs.map(run))
  else for (const job of jobs) await run(job)
}

/** A comment by the colleague and its event, as the comment route writes them. */
const comment = async (prisma: PrismaClient, world: World, taskId: string) => {
  const row = await prisma.taskComment.create({
    data: { authorUserId: world.colleagueId, body: 'One more thing.', organizationId: world.organizationId, taskId },
  })
  return prisma.taskEvent.create({
    data: { eventType: 'comment_added', payload: { by: world.colleagueId, commentId: row.id, origin: SESSION }, taskId },
  })
}

const workOf = (prisma: PrismaClient, world: World, taskId: string) =>
  prisma.agentTicketWork.findFirstOrThrow({ where: { taskId, triggerId: world.triggerId }, orderBy: { createdAt: 'desc' } })

const kickoffOf = async (prisma: PrismaClient, threadId: string) => (await prisma.message.findFirstOrThrow({
  where: { threadId, metadata: { path: ['ticketWorkKickoff', 'workId'], not: Prisma.AnyNull } },
  orderBy: { createdAt: 'desc' },
})).content

runDatabaseTest('three pickups start independently of a two-machine pool and ending work closes only its session', async () => {
  await withWorld(async (world, prisma) => {
    const seen = new Set<string>()
    const tasks = []
    for (const title of ['Fix login redirect', 'Add dark mode', 'Speed up search']) {
      const taskId = await ticket(prisma, world, title)
      await moveTo(prisma, world, taskId, world.columns.inProgress)
      tasks.push(taskId)
    }
    await drain(prisma, world, seen, true)
    const records = await prisma.agentTicketWork.findMany({ where: { taskId: { in: tasks } } })
    const deliveries = records.length === 3 ? [] : await prisma.agentTriggerDelivery.findMany({
      where: { triggerId: world.triggerId },
      select: { status: true, errorMessage: true, payload: true },
    })
    assert.equal(records.length, 3, `Pickup delivery outcomes: ${JSON.stringify(deliveries)}`)
    assert.ok(records.every((work) => work.status === 'active' && work.executorId === null && work.policyId === null))
    const last = records[2]!
    assert.equal(last.lastWakeReason, 'pickup')
    assert.doesNotMatch(await kickoffOf(prisma, last.threadId), /queued at position|all 2 machines are busy/)
    assert.equal(await prisma.taskEvent.count({ where: { taskId: { in: tasks }, eventType: 'work_queued' } }), 0)

    // An existing session retains its original machine and namespace for teardown.
    const one = records[0]!
    const sessionId = randomUUID()
    await prisma.agentTicketWork.update({ where: { id: one.id }, data: {
      executorId: world.minis, policyId: world.policyId, lastPrState: 'MERGED', sessionIds: [sessionId],
    } })
    await moveTo(prisma, world, one.taskId, world.columns.done)
    const ended = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: one.id } })
    assert.deepEqual([ended.status, ended.stateReason], ['done', 'left_flow'],
      'a machine observation alone does not certify a merge on an ordinary move')
    const close = await prisma.executorCodingSessionCloseRequest.findFirstOrThrow({ where: { sessionId } })
    assert.deepEqual([close.executorId, close.reason], [world.minis, 'ticket_left_flow'])
  })
})

runDatabaseTest('an offline computer does not prevent a follow-up run', async () => {
  await withWorld(async (world, prisma) => {
    const seen = new Set<string>()
    const taskId = await ticket(prisma, world, 'Fix login redirect')
    await moveTo(prisma, world, taskId, world.columns.inProgress)
    await drain(prisma, world, seen)
    const work = await workOf(prisma, world, taskId)
    assert.equal(work.status, 'active')
    await prisma.run.updateMany({ where: { threadId: work.threadId }, data: { status: 'completed' } })
    const runs = await prisma.run.count({ where: { threadId: work.threadId } })
    await prisma.executor.update({ where: { id: world.minis }, data: { status: 'offline' } })
    const commented = await comment(prisma, world, taskId)
    await dispatchTicketEvent(prisma, { organizationId: world.organizationId, taskEventId: commented.id },
      { humanAuthorityAdmission: localFixtureAdmission(prisma) })
    const waiting = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.deepEqual([waiting.status, waiting.stateReason, waiting.executorId], ['active', null, null])
    assert.equal(await prisma.run.count({ where: { threadId: work.threadId } }), runs + 1)
    assert.equal(await prisma.taskEvent.count({ where: { eventType: 'work_paused', taskId } }), 0)

  })
})

runDatabaseTest('a historical policy spend limit does not stop a follow-up', async () => {
  await withWorld(async (world, prisma) => {
    const seen = new Set<string>()
    const taskId = await ticket(prisma, world, 'Fix login redirect')
    await moveTo(prisma, world, taskId, world.columns.inProgress)
    await drain(prisma, world, seen)
    const work = await workOf(prisma, world, taskId)
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { costUsd: 21 } })
    const commented = await comment(prisma, world, taskId)
    await dispatchTicketEvent(prisma, { organizationId: world.organizationId, taskEventId: commented.id },
      { humanAuthorityAdmission: localFixtureAdmission(prisma) })
    const stopped = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.deepEqual([stopped.status, stopped.stateReason], ['active', null])
    const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({
      where: { dedupeKey: `ticket:${world.triggerId}:${commented.id}` },
    })
    assert.deepEqual([delivery.status, (delivery.payload as { skipReason?: string }).skipReason], ['delivered', undefined])
  })
})

runDatabaseTest('a document edit reaching ticket work resolves its existing Computers grants', async () => {
  await withWorld(async (world, prisma) => {
    const seen = new Set<string>()
    const taskId = await ticket(prisma, world, 'Fix login redirect')
    await moveTo(prisma, world, taskId, world.columns.inProgress)
    await drain(prisma, world, seen)
    const work = await workOf(prisma, world, taskId)
    assert.equal(work.status, 'active')
    await prisma.run.updateMany({ where: { threadId: work.threadId }, data: { status: 'completed' } })
    const before = new Set((await prisma.run.findMany({ where: { threadId: work.threadId }, select: { id: true } }))
      .map((run) => run.id))
    // The document trigger's router hands the change to the work through the seam, as T2's does.
    const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: world.triggerId } })
    const delivery = await prisma.agentTriggerDelivery.create({
      data: { dedupeKey: `document:${randomUUID()}`, payload: {}, source: 'follow', status: 'delivered', triggerId: trigger.id },
    })
    const seam = createTicketWorkSeam(prisma, localFixtureAdmission(prisma))
    const preparedTrigger = await seam.prepare({ workId: work.id, trigger: {
      agentId: world.agentId, config: TicketChangedStoredConfigSchema.parse(trigger.config), id: trigger.id,
      organizationId: world.organizationId, targetChannelId: trigger.targetChannelId,
    } })
    const outcome = await prisma.$transaction((tx) => seam.wakeTicketWork(tx, {
      trigger: preparedTrigger,
      task: { id: taskId, projectId: world.projectId },
      event: {
        createdAt: new Date(), described: { summary: 'a person edited a watched document', text: 'Login spec v3.' },
        eventType: 'document_changed', id: randomUUID(), kind: 'document',
      },
      workId: work.id,
      reason: 'document_changed',
      untrusted: false,
      machineLess: false,
      resumes: false,
      deliveryId: delivery.id,
    }))
    assert.equal(outcome.outcome, 'woken')
    const run = await prisma.run.findFirstOrThrow({
      where: { threadId: work.threadId, id: { notIn: [...before] } }, orderBy: { createdAt: 'desc' },
    })
    const job = RunExecuteJobPayloadSchema.parse((await prisma.queueJob.findFirstOrThrow({
      where: { topic: 'run.execute', payload: { path: ['runId'], equals: run.id } },
    })).payload)
    // The run uses both assigned computers without a standing-policy binding.
    const machine = await bindTicketWorkMachine(prisma, { job, runId: run.id, workId: work.id })
    assert.equal(machine.bound, true)
    const bindings = await prisma.executorBinding.findMany({
      where: { runId: run.id }, select: { executorId: true, standingPolicyId: true, ticketWorkId: true },
    })
    assert.equal(bindings.length, 4)
    assert.deepEqual(new Set(bindings.map((binding) => binding.executorId)), new Set([world.minis, world.studio]))
    for (const binding of bindings) {
      assert.equal(binding.standingPolicyId, null)
      assert.equal(binding.ticketWorkId, work.id)
    }
    await prisma.executorBinding.deleteMany({ where: { runId: run.id } })
  })
})
