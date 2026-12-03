import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  AGENT_REMINDER_PURPOSE,
  CLIENTS_REPLY_PURPOSE,
  TICKET_WORK_PURPOSE,
  type AuthorizedActionContext,
  type RunExecuteJobPayload,
} from '@nessie/schemas'

import { assertRunAdmission } from '../src/independent-run-admission.js'
import { claimThreadRunOrPend, drainPendingThreadMessages } from '../src/thread-serialization.js'

// A ticket-work wake is a hidden `system` kickoff rebuilt from its work record,
// and its run acts as the agent with no effective user. Folded into an ordinary
// batch it would either lose its facts behind a person's message or, when it
// is the latest row, run that person's message under the agent's authority.
// So a pended `ticket.work` row drains alone, between the batches around it.
// A `check_back_in` reminder outside ticket work is the same kind of wake
// (`agent.reminder`): batched behind a person's message it would re-arm that
// person's identity, so it drains alone too. So is a customer's wake of a
// Clients channel's agent (`clients.reply`), which also acts as the agent.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const WAKES = [
  ['ticket-work wake', TICKET_WORK_PURPOSE],
  ['reminder wake', AGENT_REMINDER_PURPOSE],
  ['Clients reply wake', CLIENTS_REPLY_PURPOSE],
] as const

for (const [name, purpose] of WAKES) {
runDatabaseTest(`a ${name} pended between people's messages drains as a run of its own`, async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `ticket-work drain ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'Nessie', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Engineering', projectId: project.id } })
  const [person, channel, agent] = await Promise.all([
    prisma.user.create({ data: { displayName: 'Ondrej', email: `ticket-work-drain-${randomUUID()}@example.com` } }),
    prisma.channel.create({ data: {
      label: 'eng', organizationId: organization.id, projectId: project.id, slug: `eng-${randomUUID()}`, teamId: team.id,
    } }),
    prisma.agent.create({ data: { name: 'CTO', organizationId: organization.id } }),
  ])
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'NES-142 Fix login redirect' } })
  t.after(async () => {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${thread.id}`)
    await prisma.runThreadPendingMessage.deleteMany({ where: { threadId: thread.id } })
    await prisma.task.deleteMany({ where: { organizationId: organization.id } })
    await prisma.run.deleteMany({ where: { threadId: thread.id } })
    await prisma.message.deleteMany({ where: { threadId: thread.id } })
    await prisma.thread.delete({ where: { id: thread.id } })
    await prisma.channel.delete({ where: { id: channel.id } })
    await prisma.agent.delete({ where: { id: agent.id } })
    await prisma.team.delete({ where: { id: team.id } })
    await prisma.project.delete({ where: { id: project.id } })
    await prisma.user.delete({ where: { id: person.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })

  const ticketTrigger = purpose === TICKET_WORK_PURPOSE
    ? await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'ticket_changed',
        targetChannelId: channel.id, scopeProjectId: project.id, config: {} } }) : null
  const ticketTask = ticketTrigger ? await prisma.task.create({ data: {
    organizationId: organization.id, projectId: project.id, title: 'Fix login redirect', assigneeAgentId: agent.id,
  } }) : null
  const ticketWork = ticketTask && ticketTrigger ? await prisma.agentTicketWork.create({ data: {
    organizationId: organization.id, projectId: project.id, agentId: agent.id, taskId: ticketTask.id,
    threadId: thread.id, triggerId: ticketTrigger.id, status: 'active',
  } }) : null

  const tenant = { organizationId: parseOrganizationId(organization.id),
    teamId: parseTeamId(team.id), projectId: parseProjectId(randomUUID()) }
  const personContext = (): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: person.id, roles: ['member'] },
    tenant,
    actionContext: { requestId: randomUUID() },
  })
  const wakeContext = (): AuthorizedActionContext => ({
    actor: { actorType: 'agent', actorId: agent.id, roles: ['system'] },
    tenant,
    actionContext: { purpose, requestId: randomUUID(),
      ...(ticketWork ? { ticketWorkId: ticketWork.id, threadId: thread.id } : {}) },
  })

  // The agent is mid-run, so everything below pends.
  const schedule = await prisma.agentTrigger.create({ data: {
    agentId: agent.id, type: 'scheduled', scopeProjectId: project.id, config: {},
  } })
  const receipts = await Promise.all([0, 1, 2].map(() =>
    prisma.agentTriggerDelivery.create({ data: { triggerId: schedule.id, status: 'delivered' } })))
  const busy = await prisma.run.create({ data: {
    agentId: agent.id, threadId: thread.id, status: 'running',
    triggerId: schedule.id, triggerDeliveryId: receipts[2]!.id,
  } })
  await assertRunAdmission(prisma, { runId: busy.id, agentId: agent.id, threadId: thread.id })
  // `messages.created_at` is `timestamp(3)`; state the arrival order rather
  // than race the clock for it.
  const base = Date.now()
  const rejectedMessages = await prisma.message.createManyAndReturn({ data: Array.from({ length: 65 }, () => ({
    content: 'Unadmitted wake',
    createdAt: new Date(base - 1000),
    role: 'system',
    threadId: thread.id,
  })) })
  const rejectedIds = rejectedMessages.map(message => message.id)
  await prisma.runThreadPendingMessage.createMany({ data: rejectedIds.map(messageId => ({
    agentId: agent.id,
    channelId: channel.id,
    threadId: thread.id,
    messageId,
    actorContext: wakeContext() as Prisma.InputJsonValue,
  })) })
  const staleTrigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'scheduled' } })
  const staleDelivery = await prisma.agentTriggerDelivery.create({ data: {
    triggerId: staleTrigger.id, status: 'delivered', source: 'scheduler',
  } })
  await prisma.runThreadPendingMessage.updateMany({
    where: { messageId: rejectedIds[0]! },
    data: {
      triggerId: staleTrigger.id, triggerDeliveryId: staleDelivery.id, createdAt: new Date('2000-01-01T00:00:00Z'),
    },
  })
  await prisma.agentTrigger.update({ where: { id: staleTrigger.id }, data: { enabled: false } })
  const arrivals = [
    { role: 'user' as const, content: 'Is the redirect fixed on staging?', context: personContext(), interactive: true },
    { role: 'user' as const, content: 'Include the staging URL.', context: personContext(), interactive: true },
    { role: 'user' as const, content: 'The login page is the one in the spec.',
      context: personContext(), interactive: true, creditBudgetIntent: { limitCredits: '2.125' } },
    { role: 'system' as const, content: 'Ticket work wake: ticket_commented.', context: wakeContext(), interactive: false },
    { role: 'user' as const, content: 'Also check the mobile app.', context: personContext(), interactive: true },
  ]
  const messageIds: string[] = []
  for (const [index, arrival] of arrivals.entries()) {
    const message = await prisma.message.create({ data: {
      content: arrival.content,
      createdAt: new Date(base + index * 1_000),
      role: arrival.role,
      threadId: thread.id,
      ...(arrival.role === 'user' ? { userId: person.id } : {}),
    } })
    if (arrival.role === 'user') {
      await prisma.queueJob.create({ data: {
        topic: 'orchestrate.decide',
        idempotencyKey: `orchestrate:${message.id}`,
        payload: {
          messageId: message.id, threadId: thread.id, channelId: channel.id,
          channelAgents: [{ id: agent.id }], actorContext: { actor: { actorType: 'user', actorId: person.id } },
        },
      } })
    }
    const receipt = index < 2 ? receipts[index] : undefined
    messageIds.push(message.id)
    assert.equal(await prisma.$transaction((tx) => claimThreadRunOrPend(tx, {
      agentId: agent.id,
      threadId: thread.id,
      pending: {
        actorContext: arrival.context,
        channelId: channel.id,
        interactive: arrival.interactive,
        messageId: message.id,
        ...(receipt ? { triggerId: schedule.id, triggerDeliveryId: receipt.id } : {}),
        ...(arrival.role === 'system' ? { launchParentRunId: busy.id } : {}),
        ...(arrival.context.actionContext.ticketWorkId ? { triggerId: ticketTrigger!.id } : {}),
        ...('creditBudgetIntent' in arrival
          ? { creditBudgetIntent: arrival.creditBudgetIntent } : {}),
      },
    })), 'pended')
  }
  const [firstAsk, extraAsk, secondAsk, wake, laterAsk] = messageIds as [string, string, string, string, string]

  const expected = [
    { batch: [firstAsk, extraAsk], actorType: 'user', purpose: undefined, interactive: true, replyPlacement: 'channel' },
    { batch: [secondAsk], actorType: 'user', purpose: undefined, interactive: true,
      replyPlacement: null, creditCap: '2.125' },
    // The hidden kickoff cannot own a reply thread, so the wake answers in the
    // conversation, exactly as a direct claim of it would.
    { batch: [wake], actorType: 'agent', purpose, interactive: false, replyPlacement: 'channel' },
    { batch: [laterAsk], actorType: 'user', purpose: undefined, interactive: true, replyPlacement: null },
  ]
  let predecessorId = busy.id
  for (const turn of expected) {
    await prisma.run.update({ where: { id: predecessorId }, data: { finishedAt: new Date(), status: 'completed' } })
    const runId = await drainPendingThreadMessages(prisma, { agentId: agent.id, threadId: thread.id })
    assert.ok(runId, 'each terminal drain starts exactly one follow-up')
    assert.equal(await prisma.runThreadPendingMessage.count({ where: { messageId: { in: rejectedIds } } }), 0)

    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId }, select: {
      replyPlacement: true, triggerMessageId: true, ticketWorkId: true, triggerId: true,
      drainedMessageIds: true, drainedTriggerDeliveryIds: true, launchParentRunId: true,
      triggerDeliveryId: true,
    } })
    assert.equal(run.triggerMessageId, turn.batch[turn.batch.length - 1])
    assert.equal(run.replyPlacement, turn.replyPlacement)
    assert.deepEqual(run.drainedMessageIds, turn.batch)
    assert.equal(run.launchParentRunId, turn.actorType === 'agent' ? busy.id : null)
    const fromSchedule = turn.batch.includes(firstAsk)
    assert.deepEqual(run.drainedTriggerDeliveryIds, fromSchedule ? receipts.slice(0, 2).map(({ id }) => id) : [])
    assert.equal(run.triggerDeliveryId, fromSchedule ? receipts[1]!.id : null)
    if (fromSchedule) {
      assert.equal(await prisma.$transaction((tx) => claimThreadRunOrPend(tx, {
        agentId: agent.id, threadId: thread.id,
        pending: {
          actorContext: personContext(), channelId: channel.id, interactive: true, messageId: firstAsk,
        },
      })), 'duplicate', 'the earlier message in a batch cannot be queued again')
    }
    const ticketWake = turn.purpose === TICKET_WORK_PURPOSE
    assert.equal(run.ticketWorkId, ticketWake ? ticketWork!.id : null)
    assert.equal(run.triggerId, ticketWake ? ticketTrigger!.id : fromSchedule ? schedule.id : null)

    const job = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `run:batch:${runId}` } })
    const payload = job.payload as RunExecuteJobPayload
    assert.deepEqual(payload.batchMessageIds, turn.batch, 'nothing else is folded into this run')
    assert.equal(payload.creditBudgetIntent?.limitCredits, 'creditCap' in turn
      ? turn.creditCap : undefined)
    assert.equal(job.status, 'creditCap' in turn ? 'budget_held' : 'pending')
    assert.equal(payload.interactive, turn.interactive)
    assert.equal(payload.actorContext.tenant.teamId, team.id, 'the original selected team survives pending drain')
    assert.equal(payload.actorContext.tenant.projectId, project.id, 'execution uses the conversation project')
    assert.equal(payload.actorContext.actor.actorId, turn.actorType === 'user' ? person.id : agent.id)
    assert.equal(payload.actorContext.actor.actorType, turn.actorType)
    assert.equal(payload.actorContext.actionContext.purpose, turn.purpose)
    assert.equal(payload.actorContext.actionContext.effectiveUserId, undefined)
    predecessorId = runId
  }

  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: thread.id } }), 0)
})
}
