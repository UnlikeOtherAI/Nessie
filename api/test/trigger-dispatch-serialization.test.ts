import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { drainPendingThreadMessages, lockThreadRunSlot } from '@nessie/db'
import { holdAgent, whileItWaits } from '../../packages/team-admin/test/agent-source-conversation-fixture.js'
import {
  createAgentTodoTemplate,
  materializeScheduledAgentTodosForRun,
  readAgentTodoScheduledKickoff,
} from '@nessie/team-admin'

import { dispatchAgentTrigger } from '../src/services/trigger-dispatch.js'

// Integration tests against the local Postgres (see AGENTS.md): API-side
// trigger dispatch (webhook intake + manual fire) takes the same per-
// (agent, thread) claim as the worker paths, so a fire that arrives while a
// run is in flight waits for its own turn.
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  organizationId: string
  projectId: string
  teamId: string
  channelId: string
  threadId: string
  agentId: string
  triggerId: string
}

const seedTeam = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `trg-ser ${randomUUID()}` } })
  const project = await prisma.project.create({
    data: { name: 'p', organizationId: org.id },
  })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: 'c',
      slug: `c-${randomUUID()}`,
      organizationId: org.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: {
    name: 'A', organizationId: org.id, projectId: project.id, teamId: team.id,
  } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const trigger = await prisma.agentTrigger.create({
    data: {
      agentId: agent.id,
      type: 'webhook',
      targetChannelId: channel.id,
      targetThreadId: thread.id,
    },
  })
  return {
    organizationId: org.id,
    projectId: project.id,
    teamId: team.id,
    channelId: channel.id,
    threadId: thread.id,
    agentId: agent.id,
    triggerId: trigger.id,
  }
}

// `run.execute` payloads carry a top-level `threadId`, so the seed's thread
// scopes the delete to this suite's own jobs. An `idempotency_key LIKE
// 'run:batch:%'` sweep would match every suite's jobs — and `pnpm -r test`
// (CI) runs the api and worker suites concurrently against one database, so it
// would delete a job the worker's serialization suite is about to count.
const cleanup = async (prisma: PrismaClient, seed: Seed) => {
  await prisma
    .$executeRaw`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${seed.threadId}`
    .catch(() => undefined)
  await prisma.runThreadPendingMessage.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.agentTodo.deleteMany({ where: { agentId: seed.agentId } })
  await prisma.agentTodoTemplate.deleteMany({ where: { agentId: seed.agentId } })
  await prisma.agentTriggerDelivery.deleteMany({ where: { triggerId: seed.triggerId } })
  await prisma.taskEvent.deleteMany({ where: { task: { organizationId: seed.organizationId } } })
  await prisma.task.deleteMany({ where: { organizationId: seed.organizationId } })
  await prisma.message.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.run.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.agentTrigger.deleteMany({ where: { id: seed.triggerId } })
  await prisma.agentBinding.deleteMany({ where: { channelId: seed.channelId } })
  await prisma.thread.deleteMany({ where: { channelId: seed.channelId } })
  await prisma.channel.deleteMany({ where: { id: seed.channelId } })
  await prisma.agent.deleteMany({ where: { id: seed.agentId } })
  await prisma.team.deleteMany({ where: { id: seed.teamId } })
  await prisma.project.deleteMany({ where: { id: seed.projectId } })
  await prisma.organization.deleteMany({ where: { id: seed.organizationId } })
}

runDatabaseTest('webhook dispatch while a run is active pends, then drains into one linked follow-up', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })

  // A scheduled fire already holds the slot. It must still be able to
  // take its trigger while this API fire waits for that same slot.
  const first = await whileItWaits(prisma, seed.triggerId,
    tx => lockThreadRunSlot(tx, seed), () => dispatchAgentTrigger(prisma, {
      dedupeKey: `d-${randomUUID()}`, payload: { n: 1 }, source: 'webhook', triggerId: seed.triggerId,
    }))
  assert.equal(first.kind, 'queued')
  if (first.kind !== 'queued') return
  assert.ok(first.runId)
  assert.equal(first.existing, false)

  // Deletion takes the agent first and then its triggers. The fire must
  // let it get that far before claiming the trigger itself.
  const second = await whileItWaits(prisma, seed.triggerId, holdAgent(seed.agentId),
    () => dispatchAgentTrigger(prisma, {
      dedupeKey: `d-${randomUUID()}`, payload: { n: 2 }, source: 'webhook', triggerId: seed.triggerId,
    }))
  assert.equal(second.kind, 'queued')
  if (second.kind !== 'queued') return
  // No run yet — the fire is a durable pending marker + delivered delivery.
  assert.equal(second.runId, undefined)
  assert.equal(second.delivery.status, 'delivered')

  const runs = await prisma.run.findMany({
    where: { agentId: seed.agentId, threadId: seed.threadId },
  })
  assert.equal(runs.length, 1)

  const pendings = await prisma.runThreadPendingMessage.findMany({
    where: { agentId: seed.agentId, threadId: seed.threadId },
  })
  assert.equal(pendings.length, 1)
  assert.equal(pendings[0]?.triggerId, seed.triggerId)
  assert.equal(pendings[0]?.triggerDeliveryId, second.delivery.id)

  // A dedupe-key replay of the pended fire is recognized as existing (never
  // re-fired, never mis-marked failed).
  const replay = await dispatchAgentTrigger(prisma, {
    dedupeKey: second.delivery.dedupeKey,
    payload: { n: 2 },
    source: 'webhook',
    triggerId: seed.triggerId,
  })
  assert.equal(replay.kind, 'queued')
  if (replay.kind !== 'queued') return
  assert.equal(replay.existing, true)
  const deliveryAfterReplay = await prisma.agentTriggerDelivery.findUnique({
    where: { id: second.delivery.id },
  })
  assert.equal(deliveryAfterReplay?.status, 'delivered')

  // The in-flight run goes terminal; the drain delivers the pended fire as
  // ONE follow-up run carrying the trigger linkage.
  await prisma.run.update({
    where: { id: runs[0]!.id },
    data: { status: 'completed', finishedAt: new Date() },
  })
  // A writer already deleting either parent must be able to finish. A drain
  // cannot take the delivery first and then wait on its parent's foreign key.
  for (const parent of ['agent', 'trigger', 'edit']) {
    await prisma.$transaction(async held => {
      if (parent === 'agent') await held.$queryRaw`SELECT id FROM agents WHERE id = ${seed.agentId}::uuid FOR UPDATE`
      else if (parent === 'edit') {
        await held.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${seed.triggerId}::uuid FOR NO KEY UPDATE`
      } else await held.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${seed.triggerId}::uuid FOR UPDATE`
      const result = await prisma.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`
        return drainPendingThreadMessages(tx, { agentId: seed.agentId, threadId: seed.threadId })
      })
      assert.equal(result, null, parent)
      assert.equal(await held.runThreadPendingMessage.count({ where: { triggerDeliveryId: second.delivery.id } }), 1)
      assert.equal((await held.agentTriggerDelivery.findUniqueOrThrow({ where: { id: second.delivery.id } })).status,
        'delivered')
    })
  }
  const followUpRunId = await drainPendingThreadMessages(prisma, {
    agentId: seed.agentId,
    threadId: seed.threadId,
  })
  assert.ok(followUpRunId)

  const followUp = await prisma.run.findUniqueOrThrow({ where: { id: followUpRunId } })
  assert.equal(followUp.triggerId, seed.triggerId)
  assert.equal(followUp.triggerDeliveryId, second.delivery.id)
  assert.equal(
    await prisma.runThreadPendingMessage.count({
      where: { agentId: seed.agentId, threadId: seed.threadId },
    }),
    0,
  )
  assert.equal(
    (await prisma.run.findMany({ where: { agentId: seed.agentId, threadId: seed.threadId } }))
      .length,
    2,
  )
})

runDatabaseTest('pending manual fires each materialize their own pinned checklist in order', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })

  await prisma.agent.update({ where: { id: seed.agentId }, data: { todosEnabled: true } })
  const template = await createAgentTodoTemplate(prisma, {
    agentId: seed.agentId,
    authorType: 'user',
    createdByUserId: null,
    name: 'Pinned scheduled checklist',
    organizationId: seed.organizationId,
    teamId: seed.teamId,
    proposedByRunId: null,
    status: 'active',
    steps: [{ instructions: 'Keep this copied instruction.', key: 'copy', title: 'Copy' }],
  })
  const secondTemplate = await createAgentTodoTemplate(prisma, {
    agentId: seed.agentId,
    authorType: 'user',
    createdByUserId: null,
    name: 'Second scheduled checklist',
    organizationId: seed.organizationId,
    teamId: seed.teamId,
    proposedByRunId: null,
    status: 'active',
    steps: [{ instructions: 'Keep this second instruction.', key: 'second', title: 'Second' }],
  })
  const secondTrigger = await prisma.agentTrigger.create({
    data: {
      agentId: seed.agentId,
      config: { todoTemplateId: secondTemplate.id },
      targetChannelId: seed.channelId,
      targetThreadId: seed.threadId,
      type: 'webhook',
    },
  })
  await prisma.agentTrigger.update({
    where: { id: seed.triggerId },
    data: { config: { todoTemplateId: template.id } },
  })

  const first = await dispatchAgentTrigger(prisma, {
    payload: { source: 'manual' }, source: 'manual', triggerId: seed.triggerId,
  })
  assert.equal(first.kind, 'queued')
  const directKickoff = await prisma.message.findFirstOrThrow({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    where: { threadId: seed.threadId },
  })
  assert.deepEqual(directKickoff.metadata, {
    todoScheduledKickoff: {
      todoTemplates: [{ templateId: template.id, triggerId: seed.triggerId }],
    },
  })
  const second = await dispatchAgentTrigger(prisma, {
    payload: { source: 'manual-again' }, source: 'manual', triggerId: seed.triggerId,
  })
  assert.equal(second.kind, 'queued')
  const third = await dispatchAgentTrigger(prisma, {
    payload: { source: 'manual-other-template' }, source: 'manual', triggerId: secondTrigger.id,
  })
  assert.equal(third.kind, 'queued')

  const firstRun = await prisma.run.findFirstOrThrow({
    where: { agentId: seed.agentId, threadId: seed.threadId },
  })
  let activeRunId = firstRun.id
  const todoIds: string[] = []
  for (const pending of [
    { fire: second, template, triggerId: seed.triggerId },
    { fire: third, template: secondTemplate, triggerId: secondTrigger.id },
  ]) {
    await prisma.run.update({
      where: { id: activeRunId }, data: { finishedAt: new Date(), status: 'completed' },
    })
    const runId = await drainPendingThreadMessages(prisma, { agentId: seed.agentId, threadId: seed.threadId })
    assert.ok(runId)
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
    assert.equal(run.triggerId, pending.triggerId)
    assert.equal(run.triggerDeliveryId, pending.fire.delivery.id)
    assert.ok(run.triggerMessageId)
    const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: run.triggerMessageId } })
    const scheduled = readAgentTodoScheduledKickoff(kickoff.metadata)
    assert.ok(scheduled)
    assert.deepEqual(scheduled.todoTemplates, [{ templateId: pending.template.id, triggerId: pending.triggerId }])
    const todos = await materializeScheduledAgentTodosForRun(prisma, {
      agentId: seed.agentId, organizationId: seed.organizationId, teamId: seed.teamId,
      runId, executorToken: null, templateRefs: scheduled.todoTemplates, threadId: seed.threadId,
    })
    assert.equal(todos.length, 1)
    const [todo] = todos
    assert.ok(todo)
    assert.equal(todo.templateVersion, pending.template.version)
    assert.equal(todo.triggerId, pending.triggerId)
    todoIds.push(todo.id)
    activeRunId = runId
  }
  await prisma.agentTodoTemplate.update({
    where: { id: template.id },
    data: {
      steps: [{ instructions: 'Changed after materialization.', key: 'copy', title: 'Copy' }],
      version: { increment: 1 },
    },
  })
  const copied = await prisma.agentTodo.findUniqueOrThrow({
    include: { steps: true }, where: { id: todoIds[0] ?? assert.fail('missing to-do') },
  })
  assert.equal(copied.steps[0]?.instructions, 'Keep this copied instruction.')
})
