import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { assertRunAdmission, captureRunAuthorityOrigin, drainPendingThreadMessages } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import {
  AGENT_REMINDER_NOTE_ACCEPTED_CHARS,
  AGENT_REMINDER_NOTE_MAX_CHARS,
  AGENT_REMINDER_PENDING_PER_THREAD,
  AGENT_REMINDER_PURPOSE,
  HumanAuthorizationOriginSchema,
  RunExecuteJobPayloadSchema,
  TICKET_WORK_PURPOSE,
  TicketWorkThreadEventSchema,
} from '@nessie/schemas'

import { ensureTicketWorkCheckBack, TICKET_WORK_HOURLY_CHECK_NOTE } from '@nessie/team-admin'

import { sweepDueAgentReminders } from '../../src/control/agent-reminder-fire.js'
import { checkSponsoredChild } from '../../test-harness/nested-sponsored-start.js'
import { createWorkerHumanAuthority, HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs,
  finishRuns,
  move,
  newTask,
  seedTicketWork,
  ticketWorkToolContext,
  type TicketWorkSeed,
} from './ticket-work-fixture.js'

// `check_back_in` against Postgres (docs/standards/ticket-work.md →
// "Reminders, the quiet wake and the sweep"): the tool's range and coercion,
// one pending reminder per work record, a reminder that fires as the record's
// own `ticket.work` wake and ends with it — and outside ticket work, a wake of
// the agent as itself that never re-arms the person who was talking, refused
// where it could, and capped.

const startWork = async (prisma: PrismaClient, s: TicketWorkSeed) => {
  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, new Set())
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  await finishRuns(prisma, work.threadId)
  return { task, work }
}

const pendingOf = (prisma: PrismaClient, where: { workId?: string; threadId?: string }) =>
  prisma.agentReminder.findMany({ where: { ...where, status: 'pending' } })

/** A tool context whose run is a real row, as the reminder names the run that set it. */
const onRealRun = async (
  prisma: PrismaClient,
  context: BuiltinToolRuntimeContext,
): Promise<BuiltinToolRuntimeContext> => {
  const run = await prisma.run.create({
    data: { agentId: context.agentId, threadId: context.run.threadId, status: 'completed' },
  })
  return { ...context, run: { ...context.run, id: run.id } }
}

/** Make a reminder due now, without waiting for it. */
const dueNow = (prisma: PrismaClient, id: string) =>
  prisma.agentReminder.update({ where: { id }, data: { dueAt: new Date(Date.now() - 1_000) } })

runDatabaseTest('check_back_in takes "15" as 15, refuses what is out of range with the range, and replaces the ticket\'s reminder', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { work } = await startWork(prisma, s)
  const context = await onRealRun(prisma, ticketWorkToolContext(prisma, s, work))

  const before = Date.now()
  const set = await executeBuiltinTool('check_back_in', { minutes: '15', note: 'waiting for CI' }, context)
  assert.equal(set.success, true, set.output)
  assert.match(set.output, /Reminder set \| reminderId=/)
  const [first] = await pendingOf(prisma, { workId: work.id })
  assert.ok(first)
  assert.equal(first.threadId, work.threadId)
  assert.equal(first.createdByRunId, context.run.id)
  const minutes = (first.dueAt.getTime() - before) / 60_000
  assert.ok(minutes > 14.9 && minutes < 15.1, `due in 15 minutes, not ${minutes}`)

  for (const minutes of ['3', 4, 1441, '15.5', 'soon']) {
    const refused = await executeBuiltinTool('check_back_in', { minutes, note: 'waiting' }, context)
    assert.equal(refused.success, false, `minutes ${JSON.stringify(minutes)}`)
    assert.match(refused.output, /a whole number from 5 to 1440/, `minutes ${JSON.stringify(minutes)}`)
  }

  // A model overshoots the length it is told, so a note is refused only well past it, naming the told length.
  assert.ok(AGENT_REMINDER_NOTE_ACCEPTED_CHARS > AGENT_REMINDER_NOTE_MAX_CHARS)
  const long = 'n'.repeat(AGENT_REMINDER_NOTE_ACCEPTED_CHARS)
  assert.equal((await executeBuiltinTool('check_back_in', { minutes: 20, note: long }, context)).success, true)
  const tooLong = await executeBuiltinTool('check_back_in', { minutes: 20, note: `${long}n` }, context)
  assert.equal(tooLong.success, false)
  assert.match(tooLong.output, new RegExp(`Keep note to ${AGENT_REMINDER_NOTE_MAX_CHARS} characters`))
  const replaced = await executeBuiltinTool('check_back_in', { minutes: 30, note: 'waiting for review' }, context)
  assert.equal(replaced.success, true, replaced.output)
  assert.match(replaced.output, /replaces this ticket's earlier pending reminder/)
  const pending = await pendingOf(prisma, { workId: work.id })
  assert.deepEqual(pending.map((row) => row.note), ['waiting for review'])
  const old = await prisma.agentReminder.findUniqueOrThrow({ where: { id: first.id } })
  assert.deepEqual([old.status, old.cancelledReason], ['cancelled', 'replaced'])
})

runDatabaseTest('a ticket reminder fires as the record\'s own ticket.work wake, counted, and ends with the record', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { task, work } = await startWork(prisma, s)
  const context = await onRealRun(prisma, ticketWorkToolContext(prisma, s, work))
  assert.equal(
    (await executeBuiltinTool('check_back_in', { minutes: 5, note: 'waiting for CI' }, context)).success,
    true,
  )
  const [reminder] = await pendingOf(prisma, { workId: work.id })
  await dueNow(prisma, reminder!.id)

  await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
  // A second tick finds nothing left to fire: the claim was one.
  await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })

  const fired = await prisma.agentReminder.findUniqueOrThrow({ where: { id: reminder!.id } })
  assert.equal(fired.status, 'fired')
  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `reminder:${reminder!.id}` } },
  })
  assert.equal(delivery.status, 'delivered')
  assert.equal(delivery.source, 'reminder')
  const after = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.equal(after.wakeCount, 2, 'the reminder counts against wakesPerTicket')
  assert.equal(after.lastWakeReason, 'reminder')

  // Woken as the agent, as a ticket.work run of this record, with nobody behind it.
  const run = await prisma.run.findFirstOrThrow({ where: { threadId: work.threadId, status: 'pending' } })
  const job = await prisma.queueJob.findFirstOrThrow({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: run.id } },
  })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  assert.equal(payload.actorContext.actor.actorType, 'agent')
  assert.equal(payload.actorContext.actionContext.purpose, TICKET_WORK_PURPOSE)
  assert.equal(payload.actorContext.actionContext.ticketWorkId, work.id)
  assert.equal(payload.actorContext.actionContext.effectiveUserId, undefined)
  assert.notEqual(payload.interactive, true, 'nobody is at the keyboard')
  const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: run.triggerMessageId! } })
  // The test moved it due at once, so it says so; a real one says its minutes.
  assert.match(
    kickoff.content,
    new RegExp('^## Why you were woken\nreminder: The reminder you set at \\d\\d:\\d\\d UTC to check back in '
      + '\\d+ minutes fired\\. Your note: "waiting for CI"'),
  )
  assert.match(kickoff.content, /Pending reminder: none\./)
  assert.match(kickoff.content, /You own this ticket end to end until it is done/)
  assert.match(kickoff.content, /woken at least every 60 minutes/)
  const rows = (await prisma.message.findMany({ where: { threadId: work.threadId, role: 'system' } }))
    .flatMap((message) => {
      const metadata = message.metadata as Record<string, unknown> | null
      const event = TicketWorkThreadEventSchema.safeParse(metadata?.ticketWorkEvent)
      return event.success ? [message.content] : []
    })
  assert.ok(rows.includes('Woken: reminder, waiting for CI'), rows.join(' | '))

  // Another reminder, then the ticket leaves the flow: cancelled in the move.
  await finishRuns(prisma, work.threadId)
  assert.equal(
    (await executeBuiltinTool('check_back_in', { minutes: 60, note: 'check the deploy' }, context)).success,
    true,
  )
  const [second] = await pendingOf(prisma, { workId: work.id })
  await move(prisma, s, task.id, s.columns.done)
  const cancelled = await prisma.agentReminder.findUniqueOrThrow({ where: { id: second!.id } })
  assert.deepEqual([cancelled.status, cancelled.cancelledReason], ['cancelled', 'work_ended'])
  const ended = await executeBuiltinTool('check_back_in', { minutes: 10, note: 'too late' }, context)
  assert.equal(ended.success, false)
  assert.match(ended.output, /work has ended/)
})

/** A shared agent's autonomous run in an ordinary room. */
const agentRunContext = async (
  prisma: PrismaClient,
  s: TicketWorkSeed,
  threadId: string,
  channel: { id: string; systemChannelType?: string | null },
  principalUserId?: string,
): Promise<BuiltinToolRuntimeContext> => onRealRun(prisma, {
  actorContext: {
    actor: { actorId: s.agentId, actorType: 'agent', roles: ['system'] },
    actionContext: { purpose: 'scheduler', requestId: randomUUID(),
      authorizerOrigin: HumanAuthorizationOriginSchema.parse({
        organizationId: s.organizationId, teamId: s.teamId, userId: s.editorId,
      }) },
    tenant: { organizationId: s.organizationId, teamId: s.teamId },
  },
  agentId: s.agentId,
  agentKind: 'shared',
  channel: {
    id: channel.id, organizationId: s.organizationId, projectId: s.projectId,
    systemChannelType: channel.systemChannelType ?? null,
  },
  consumedSources: createConsumedSourceSink(),
  ledgerIdentity: null,
  prisma,
  realtimeTransport: { publishWs: async () => undefined },
  run: {
    id: randomUUID(), interactive: true, messageId: randomUUID(), threadId,
    ...(principalUserId ? { principalUserId } : {}),
  },
  toolCallId: randomUUID(),
} as unknown as BuiltinToolRuntimeContext)

runDatabaseTest('outside ticket work a reminder wakes the agent as itself, never as the person who asked', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const thread = await prisma.thread.create({ data: { channelId: s.channelId, agentId: s.agentId, title: 'Release' } })
  const context = await agentRunContext(prisma, s, thread.id, { id: s.channelId })
  const trigger = await prisma.agentTrigger.create({ data: {
    agentId: s.agentId, type: 'scheduled', enabled: true, status: 'active',
    targetChannelId: s.channelId, targetThreadId: thread.id,
  } })
  const delivery = await prisma.agentTriggerDelivery.create({ data: {
    triggerId: trigger.id, status: 'delivered', source: 'scheduler',
    launchRevision: trigger.launchRevision, deliveredAt: new Date(),
  } })
  await prisma.run.update({ where: { id: context.run.id }, data: {
    triggerId: trigger.id, triggerDeliveryId: delivery.id,
  } })
  await captureRunAuthorityOrigin(prisma, context.run.id, context.actorContext)
  await assertRunAdmission(prisma, { runId: context.run.id, agentId: s.agentId, threadId: thread.id })

  const set = await executeBuiltinTool('check_back_in', { minutes: 20, note: 'see if the release went out' }, context)
  assert.equal(set.success, true, set.output)
  assert.match(set.output, /wake as yourself in this conversation/)
  const [reminder] = await pendingOf(prisma, { threadId: thread.id })
  assert.equal(reminder?.workId, null)
  await dueNow(prisma, reminder!.id)
  await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })

  assert.equal((await prisma.agentReminder.findUniqueOrThrow({ where: { id: reminder!.id } })).status, 'fired')
  await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
  const run = await prisma.run.findFirstOrThrow({ where: { threadId: thread.id, status: 'pending' } })
  const job = await prisma.queueJob.findFirstOrThrow({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: run.id } },
  })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  assert.equal(payload.actorContext.actor.actorType, 'agent')
  assert.equal(payload.actorContext.actor.actorId, s.agentId)
  assert.equal(payload.actorContext.actionContext.purpose, AGENT_REMINDER_PURPOSE)
  assert.equal(payload.actorContext.actionContext.effectiveUserId, undefined, 'the person who asked is not re-armed')
  assert.notEqual(payload.interactive, true, 'nobody is at the keyboard')
  const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: run.triggerMessageId! } })
  assert.equal(kickoff.role, 'system')
  assert.match(kickoff.content, /Your note: "see if the release went out"/)
  assert.match(kickoff.content, /No person is waiting for a reply/)

  const occurrence = await prisma.agentTriggerDelivery.findMany({
    where: { source: AGENT_REMINDER_PURPOSE, dedupeKey: reminder!.id },
  })
  assert.equal(occurrence.length, 1, 'a scheduler replay creates no second occurrence')
  assert.equal(run.triggerDeliveryId, occurrence[0]!.id)
  assert.equal(run.triggerId, occurrence[0]!.triggerId)
  assert.equal(run.launchParentRunId, context.run.id)
  const deniedChild = await checkSponsoredChild(prisma, run, {
    ...s, root: delivery.id, subject: s.editorId,
  })
  assert.equal(payload.actorContext.actionContext.authorizerOrigin?.userId, s.editorId)
  assert.deepEqual(await createWorkerHumanAuthority({
    prisma, humanAuthorityAdmission: localFixtureAdmission(prisma),
  }, payload.actorContext)(), { status: 'machine' })

  const busySet = await executeBuiltinTool('check_back_in', { minutes: 5, note: 'busy but authorized' }, context)
  assert.equal(busySet.success, true, busySet.output)
  const [busyAccepted] = await pendingOf(prisma, { threadId: thread.id })
  await dueNow(prisma, busyAccepted!.id)
  await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
  const acceptedMarker = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: { threadId: thread.id } })
  await finishRuns(prisma, thread.id)
  const drainedId = await drainPendingThreadMessages(prisma, { agentId: s.agentId, threadId: thread.id })
  assert.ok(drainedId)
  const drained = await prisma.run.findUniqueOrThrow({ where: { id: drainedId } })
  assert.deepEqual(
    [drained.triggerId, drained.triggerDeliveryId, drained.launchParentRunId, drained.triggerMessageId],
    [acceptedMarker.triggerId, acceptedMarker.triggerDeliveryId, context.run.id, acceptedMarker.messageId],
  )

  // A busy conversation retains the exact occurrence, and a revoked sponsor never starts it.
  const later = await executeBuiltinTool('check_back_in', { minutes: 5, note: 'busy while waiting' }, context)
  assert.equal(later.success, true, later.output)
  const [busy] = await pendingOf(prisma, { threadId: thread.id })
  assert.ok(busy)
  await dueNow(prisma, busy.id)
  await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
  const marker = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: { threadId: thread.id } })
  assert.ok(marker.triggerId)
  assert.ok(marker.triggerDeliveryId)
  const beforeFire = await executeBuiltinTool('check_back_in', { minutes: 5, note: 'revoke before due' }, context)
  assert.equal(beforeFire.success, true, beforeFire.output)
  const [notAdmitted] = await pendingOf(prisma, { threadId: thread.id })
  assert.ok(notAdmitted)
  await dueNow(prisma, notAdmitted.id)
  await prisma.teamMember.delete({ where: { teamId_userId: { teamId: s.teamId, userId: s.editorId } } })
  await deniedChild(/authorize it again/)
  await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
  assert.equal((await prisma.agentReminder.findUniqueOrThrow({ where: { id: notAdmitted.id } })).status, 'cancelled')
  assert.equal(await prisma.agentTriggerDelivery.count({
    where: { source: AGENT_REMINDER_PURPOSE, dedupeKey: notAdmitted.id },
  }), 0)
  await assert.rejects(createWorkerHumanAuthority({
    prisma, humanAuthorityAdmission: localFixtureAdmission(prisma),
  }, payload.actorContext)(), HumanAuthorityDeferredError)
  await finishRuns(prisma, thread.id)
  assert.equal(await drainPendingThreadMessages(prisma, { agentId: s.agentId, threadId: thread.id }), null)
  assert.equal(await prisma.run.count({ where: { triggerDeliveryId: marker.triggerDeliveryId } }), 0)
  assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { id: marker.triggerDeliveryId! },
  })).status, 'skipped')
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.editorId } })

  // The agent left the room before its next reminder came due: nobody to wake.
  await prisma.run.updateMany({ where: { threadId: thread.id }, data: { status: 'completed' } })
  assert.equal((await executeBuiltinTool('check_back_in', { minutes: 5, note: 'again' }, context)).success, true)
  const [next] = await pendingOf(prisma, { threadId: thread.id })
  await dueNow(prisma, next!.id)
  await prisma.agentBinding.deleteMany({ where: { agentId: s.agentId, channelId: s.channelId } })
  await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
  const undelivered = await prisma.agentReminder.findUniqueOrThrow({ where: { id: next!.id } })
  assert.deepEqual([undelivered.status, undelivered.cancelledReason], ['cancelled', 'undeliverable'])
  const woken = await prisma.run.count({ where: { threadId: thread.id, triggerMessageId: { not: null } } })
  assert.equal(woken, 2, 'only the direct and drained authorized runs started')
})

runDatabaseTest('outside ticket work check_back_in is refused in a system conversation and for a presence, and never counted per day', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })

  // A Personal Assistant's or the Agent Designer's DM: a system conversation.
  const dm = await prisma.channel.create({
    data: {
      label: 'assistant',
      slug: `assistant-${randomUUID()}`,
      type: 'dm',
      visibility: 'private',
      dmKey: `pa:${randomUUID()}`,
      systemChannelType: 'personal_assistant',
      organization: { connect: { id: s.organizationId } },
      project: { connect: { id: s.projectId } },
      team: { connect: { id: s.teamId } },
    },
  })
  await prisma.agentBinding.create({ data: { agentId: s.agentId, channelId: dm.id } })
  const dmThread = await prisma.thread.create({ data: { channelId: dm.id, agentId: s.agentId, title: 'DM' } })
  const inDm = await executeBuiltinTool(
    'check_back_in',
    { minutes: 10, note: 'later' },
    await agentRunContext(prisma, s, dmThread.id, { id: dm.id, systemChannelType: 'personal_assistant' }),
  )
  assert.equal(inDm.success, false)
  assert.match(inDm.output, /refused in a direct conversation with the Personal Assistant, the Agent Designer/)

  const thread = await prisma.thread.create({ data: { channelId: s.channelId, agentId: s.agentId, title: 'Room' } })
  const presence = await executeBuiltinTool(
    'check_back_in',
    { minutes: 10, note: 'later' },
    await agentRunContext(prisma, s, thread.id, { id: s.channelId }, s.editorId),
  )
  assert.equal(presence.success, false)
  assert.match(presence.output, /while you speak for a person in this room/)
  assert.equal(await prisma.agentReminder.count({ where: { agentId: s.agentId } }), 0, 'nothing was set')

  const context = await agentRunContext(prisma, s, thread.id, { id: s.channelId })
  for (let index = 0; index < AGENT_REMINDER_PENDING_PER_THREAD; index += 1) {
    assert.equal(
      (await executeBuiltinTool('check_back_in', { minutes: 10 + index, note: `step ${index}` }, context)).success,
      true,
    )
  }
  const fourth = await executeBuiltinTool('check_back_in', { minutes: 30, note: 'one more' }, context)
  assert.equal(fourth.success, false)
  assert.match(fourth.output, /already holds 3 of your pending reminders/)

  // No count per day: an agent that already set many reminders today, here and
  // elsewhere, still checks back in another conversation.
  const other = await prisma.thread.create({ data: { channelId: s.channelId, agentId: s.agentId, title: 'Other' } })
  await prisma.agentReminder.createMany({
    data: Array.from({ length: 30 }, (_, index) => ({
      agentId: s.agentId, threadId: other.id, dueAt: new Date(), note: `earlier ${index}`,
      status: 'fired', firedAt: new Date(),
    })),
  })
  const manyToday = await executeBuiltinTool(
    'check_back_in',
    { minutes: 10, note: 'still waiting' },
    await agentRunContext(prisma, s, other.id, { id: s.channelId }),
  )
  assert.equal(manyToday.success, true, manyToday.output)
})

runDatabaseTest('parking cancels the ticket\'s reminder, and a parked ticket takes none', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const { task, work } = await startWork(prisma, s)
  const context = await onRealRun(prisma, ticketWorkToolContext(prisma, s, work))
  assert.equal(
    (await executeBuiltinTool('check_back_in', { minutes: 20, note: 'waiting for CI' }, context)).success,
    true,
  )
  const [reminder] = await pendingOf(prisma, { workId: work.id })

  // Historical parked work remains dormant until explicitly resumed.
  await move(prisma, s, task.id, s.columns.review)
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { status: 'parked' } })
  await prisma.agentReminder.update({ where: { id: reminder!.id },
    data: { status: 'cancelled', cancelledReason: 'work_parked' } })
  const cancelled = await prisma.agentReminder.findUniqueOrThrow({ where: { id: reminder!.id } })
  assert.deepEqual([cancelled.status, cancelled.cancelledReason], ['cancelled', 'work_parked'])
  await drainTicketJobs(prisma, s, seen)
  await finishRuns(prisma, work.threadId)

  const refused = await executeBuiltinTool('check_back_in', { minutes: 20, note: 'check the review' }, context)
  assert.equal(refused.success, false)
  assert.match(refused.output, /This ticket is in review, so its work waits for people/)
  assert.deepEqual(await pendingOf(prisma, { workId: work.id }), [])

  // One set just before the move that parked it, and due now, is cancelled rather than fired.
  const raced = await prisma.agentReminder.create({
    data: {
      agentId: s.agentId, threadId: work.threadId, workId: work.id, dueAt: new Date(Date.now() - 1_000), note: 'late',
    },
  })
  const wakes = (await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount
  await sweepDueAgentReminders(prisma, { limit: 20 })
  const late = await prisma.agentReminder.findUniqueOrThrow({ where: { id: raced.id } })
  assert.deepEqual([late.status, late.cancelledReason], ['cancelled', 'work_parked'])
  assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount, wakes)
})

runDatabaseTest('live ticket work is checked at least hourly: longer waits are shortened, and a run that sets none gets one', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const { task, work } = await startWork(prisma, s)
  const context = await onRealRun(prisma, ticketWorkToolContext(prisma, s, work))

  const before = Date.now()
  const long = await executeBuiltinTool('check_back_in', { minutes: 240, note: 'waiting for a long build' }, context)
  assert.equal(long.success, true, long.output)
  assert.match(long.output, /checked at least hourly, so this is 60 minutes, not 240/)
  const [shortened] = await pendingOf(prisma, { workId: work.id })
  const minutes = (shortened!.dueAt.getTime() - before) / 60_000
  assert.ok(minutes > 59.9 && minutes < 60.1, `due in 60 minutes, not ${minutes}`)

  // A pending reminder is the agent's own: the run-end check leaves it alone.
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), false)
  assert.deepEqual((await pendingOf(prisma, { workId: work.id })).map((row) => row.id), [shortened!.id])

  // A run that ends without one gets an hourly check.
  await prisma.agentReminder.update({ where: { id: shortened!.id }, data: { status: 'cancelled', cancelledReason: 'replaced' } })
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  const [hourly] = await pendingOf(prisma, { workId: work.id })
  assert.equal(hourly!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  assert.equal(hourly!.threadId, work.threadId)
  const hourlyMinutes = (hourly!.dueAt.getTime() - Date.now()) / 60_000
  assert.ok(hourlyMinutes > 59 && hourlyMinutes <= 60, `due within the hour, not ${hourlyMinutes}`)

  // Parked work waits for people, and ended work for nothing.
  await prisma.agentReminder.update({ where: { id: hourly!.id }, data: { status: 'cancelled', cancelledReason: 'replaced' } })
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { status: 'parked' } })
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), false)
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { status: 'active' } })
  await move(prisma, s, task.id, s.columns.done)
  await drainTicketJobs(prisma, s, new Set())
  const ended = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.ok(['done', 'cancelled', 'failed'].includes(ended.status), `ended, not ${ended.status}`)
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), false)
  assert.deepEqual(await pendingOf(prisma, { workId: work.id }), [])
})

runDatabaseTest('a service-only or untraceable conversation never produces an occurrence or a protected start', async t => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const thread = await prisma.thread.create({ data: { channelId: s.channelId, agentId: s.agentId, title: 'Service' } })
  const context = await agentRunContext(prisma, s, thread.id, { id: s.channelId })
  const service = structuredClone(context.actorContext)
  delete service.actionContext.authorizerOrigin
  const attempt = await executeBuiltinTool('check_back_in', { minutes: 5, note: 'service only' }, {
    ...context, actorContext: service,
  })
  assert.equal(attempt.success, false)
  assert.match(attempt.output, /needs a verified person/)
  assert.equal(await prisma.agentReminder.count({ where: { threadId: thread.id } }), 0)
  const dueAt = new Date(Date.now() - 1_000)
  await prisma.agentReminder.createMany({ data: [
    { agentId: s.agentId, threadId: thread.id, dueAt, note: 'legacy' },
    { agentId: s.agentId, threadId: thread.id, dueAt, note: 'old human sponsor without an admitted trigger',
      authorizationOrigin: { kind: 'human', origin: context.actorContext.actionContext.authorizerOrigin! } },
    { agentId: s.agentId, threadId: thread.id, dueAt, note: 'old service-only',
      authorizationOrigin: { kind: 'machine', purpose: AGENT_REMINDER_PURPOSE } },
  ] })
  await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
  assert.equal(await prisma.agentTrigger.count({ where: { targetThreadId: thread.id } }), 0)
  assert.equal(await prisma.run.count({ where: { threadId: thread.id, triggerMessageId: { not: null } } }), 0)
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: thread.id } }), 0)
})
