import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { drainPendingThreadMessages } from '@nessie/db'
import {
  AuthorizedActionContextSchema, readArrivalWatch, RunExecuteJobPayloadSchema, TriggerEventDispatchJobPayloadSchema,
} from '@nessie/schemas'
import { ensurePersonalAssistantHome } from '@nessie/team-admin'
import { listConversationSources, moveConversationUpdates } from '@nessie/team-admin/agent-source-conversation'

import { pauseAgentTrigger, resumeAgentTrigger } from '../../../api/src/services/trigger-crud.js'
import { endArrivalWatchIfDue, sweepArrivalWatches } from '../../src/control/arrival-watch-expiry.js'
import { readArrivalWatchWakes } from '../../src/control/arrival-watch-gate.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { reattemptTriggerDelivery } from '../../src/control/trigger-retry-dispatch.js'
import { admitRunJob } from '../../src/run/execute/run-job-admission.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { runStopWatchTool, runWatchForTool } from '../../src/run/watch-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { whileItWaits } from '../../../packages/team-admin/test/agent-source-conversation-fixture.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

/**
 * Where an arrival watch answers (docs/standards/arrival-watches.md): one for
 * a single arrival in the chat it was asked in, like a one-off; a repeating
 * one in a conversation of its own, like a repeating schedule; and the line a
 * watch that ran out leaves goes where it reports by then. The arrivals here
 * come through the event dispatcher, from an IMAP mailbox whose headers a
 * fixture reads, up to the run they queue.
 */
const SECRET = 'arrival-watch-conversation-secret'

const seedWatches = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `watch-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Watcher' } })
  t.after(async () => {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs
      WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}`)
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Anchor' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user',
    surfacePolicy: 'dm_only' } })
  const address = `${randomUUID()}@example.test`
  const account = await prisma.mailboxConnection.create({ data: { organizationId: organization.id, ownerUserId: user.id,
    createdByUserId: user.id, label: address, address, username: address, imapHost: 'imap.example.test',
    imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 465, status: 'active', credential: { create: {
      secretCiphertext: sealSecret(SECRET, 'fixture-password', AT_REST_SECRET_PURPOSE.mailboxCredential) } } } })
  await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: account.id, agentId: agent.id,
    organizationId: organization.id, grantedByUserId: user.id } })
  const actorContext = await admitLocalActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { effectiveUserId: user.id, requestId: randomUUID() } }))
  const home = await ensurePersonalAssistantHome(prisma, { agentId: agent.id, organizationId: organization.id,
    teamId: team.id, userId: user.id })
  const chat = await prisma.thread.create({ data: { channelId: home.channelId, agentId: agent.id,
    startedByUserId: user.id, title: 'Samples' } })
  const announced: Array<{ event: string; threadId: string }> = []
  const context = { prisma, agentId: agent.id, agentKind: 'personal_assistant', actorContext,
    run: { id: randomUUID(), interactive: true, threadId: chat.id },
    realtimeTransport: { publishWs: async (_scopes: unknown, message: { event: string; data: unknown }) => {
      announced.push({ event: message.event, threadId: (message.data as { threadId: string }).threadId })
      return message
    } },
    channel: { id: home.channelId, organizationId: organization.id, owningTeamId: team.id,
      systemChannelType: 'personal_assistant' } } as unknown as BuiltinToolRuntimeContext
  const watchFor = async (repeat: boolean) => {
    const { outputPreview } = await runWatchForTool(context, { source: 'email', from: ['@montage.example'],
      label: 'Montage replies', instructions: 'Summarise it.', repeat })
    const id = /watchId=([0-9a-f-]{36})/.exec(outputPreview)?.[1]
    assert.ok(id, outputPreview)
    return { receipt: outputPreview, row: await prisma.agentTrigger.findUniqueOrThrow({ where: { id } }) }
  }
  const viewer = { userId: user.id, organizationId: organization.id, teamId: team.id }
  const reporting = async (threadId: string) =>
    (await listConversationSources(prisma, { viewer, threadId }))?.map((source) => source.id)
  /** One mailbox receipt: every message in [uidFrom, uidUntil) is from the watched sender. */
  const arrival = (uidFrom: number, uidUntil = uidFrom + 1) => ({ connectionId: account.id, source: 'mailbox',
    uidFrom, uidUntil, uidValidity: 7, ownershipRevision: 0, folder: 'INBOX', folderIds: ['INBOX'],
    automationExcluded: false })
  const arrive = (uidFrom: number, uidUntil?: number) => dispatchEventTriggers(prisma,
    TriggerEventDispatchJobPayloadSchema.parse({ acceptedAt: new Date(Date.now() + 1_000).toISOString(), actorContext,
      dedupeKey: `mailbox-arrival:${account.id}:${uidFrom}`, eventType: 'comms.email.received',
      source: 'mailbox.events', payload: arrival(uidFrom, uidUntil) }), { encryptionSecret: SECRET,
      readHeaders: async (_endpoints, window) => Array.from({ length: window.uidUntil - window.uidFrom },
        (_, index) => ({ uid: window.uidFrom + index, from: 'wei@montage.example', classification: 'normal' })) })
  const deliveriesOf = (triggerId: string) => prisma.agentTriggerDelivery.findMany({ where: { triggerId },
    orderBy: { createdAt: 'asc' } })
  const runsOf = (triggerId: string) => prisma.run.findMany({ where: { triggerId }, orderBy: { createdAt: 'asc' } })
  const complete = (runId: string) => prisma.run.update({ where: { id: runId },
    data: { status: 'completed', finishedAt: new Date() } })
  const answer = async (run: { id: string; threadId: string }) => {
    await prisma.message.create({ data: { threadId: run.threadId, role: 'assistant', content: 'Montage replied.',
      clientMessageId: `run-reply:${run.id}` } })
    await complete(run.id)
  }
  /** Another turn holds the chat, so a wake waits behind it. */
  const keepChatBusy = () => prisma.run.create({ data: { agentId: agent.id, threadId: chat.id, status: 'running' } })
  /** The watch's date passes. */
  const runOut = async (id: string) => {
    const config = (await prisma.agentTrigger.findUniqueOrThrow({ where: { id } })).config as Prisma.JsonObject
    await prisma.agentTrigger.update({ where: { id }, data: { config: { ...config,
      watch: { ...(config['watch'] as Prisma.JsonObject), until: new Date(Date.now() - 1_000).toISOString() } } } })
  }
  const watchOf = async (id: string) =>
    readArrivalWatch((await prisma.agentTrigger.findUniqueOrThrow({ where: { id } })).config)
  const expiry = { prisma, realtimeTransport: context.realtimeTransport }
  const scopeOf = (triggerId: string) => ({ organizationId: organization.id, teamId: team.id, viewerUserId: user.id,
    triggerId })
  /** The worker picks the run's job up, as far as deciding whether there is a run to execute. */
  const pickUp = async (runId: string) => {
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      payload: { path: ['runId'], equals: runId } } })
    return admitRunJob({ prisma, realtimeTransport: null } as unknown as ExecutionDependencies,
      RunExecuteJobPayloadSchema.parse(job.payload), { attempt: 1, maxAttempts: 3 })
  }
  return { prisma, agent, home, chat, viewer, context, expiry, announced, watchFor, reporting, arrival, arrive,
    deliveriesOf, runsOf, complete, answer, keepChatBusy, runOut, watchOf, scopeOf, pickUp }
}

runDatabaseTest('a watch answers where it was asked, a repeating one in its own conversation, and ends where it reports', async (t) => {
  const { prisma, home, chat, viewer, context, expiry, announced, watchFor, reporting } = await seedWatches(t)
  const once = await watchFor(false)
  assert.equal(readArrivalWatch(once.row.config)?.repeat, false, 'the row is a watch from its first write')
  assert.equal(once.row.targetThreadId, chat.id)
  assert.equal(once.row.reportThreadId, null)
  assert.match(once.receipt, /You will wake in this conversation/)

  const repeating = await watchFor(true)
  assert.equal(repeating.row.targetThreadId, chat.id)
  assert.ok(repeating.row.reportThreadId && repeating.row.reportThreadId !== chat.id)
  assert.match(repeating.receipt, new RegExp(`a conversation of its own \\(threadId=${repeating.row.reportThreadId}\\)`))
  assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: repeating.row.reportThreadId! } })).title,
    'Montage replies')
  assert.deepEqual(announced.map((entry) => entry.threadId),
    [chat.id, repeating.row.reportThreadId], 'each is announced where it reports')
  assert.deepEqual(await reporting(chat.id), [once.row.id])
  assert.deepEqual(await reporting(repeating.row.reportThreadId!), [repeating.row.id])

  // The person moves the one they asked for once; it runs out there with nothing arrived.
  const moved = await prisma.$transaction((tx) => moveConversationUpdates(tx, { actor: viewer,
    from: { sourceIds: [once.row.id] }, to: 'new' }))
  assert.equal(moved.kind, 'moved', JSON.stringify(moved))
  const now = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: once.row.id } })
  assert.ok(now.reportThreadId && now.reportThreadId !== chat.id)
  const watch = readArrivalWatch(now.config)!
  const expired = new Date(new Date(watch.until).getTime() + 1_000)
  announced.length = 0
  assert.equal(await endArrivalWatchIfDue(expiry, once.row.id, expired), true)
  assert.deepEqual(announced, [{ event: 'conversation.updated', threadId: now.reportThreadId }],
    'the list hears that nothing reports there any more')
  const notices = await prisma.message.findMany({ where: { thread: { channelId: home.channelId },
    metadata: { path: ['arrivalWatch', 'triggerId'], equals: once.row.id } as Prisma.JsonNullableFilter } })
  assert.deepEqual(notices.map((notice) => notice.threadId), [now.reportThreadId], 'said once, where it reports now')
  assert.deepEqual(await reporting(now.reportThreadId!), [], 'an ended watch reports nowhere')

  // Stopping a watch ends it too, and the list hears of it.
  announced.length = 0
  await runStopWatchTool(context, { id: repeating.row.id })
  assert.equal(announced.length, 1)
  assert.deepEqual(await reporting(repeating.row.reportThreadId!), [])
})

runDatabaseTest('each message of one mailbox receipt wakes a repeating watch, in its own conversation', async (t) => {
  const { chat, watchFor, arrive, deliveriesOf, runsOf } = await seedWatches(t)
  const { row } = await watchFor(true)
  await arrive(10, 12)
  await arrive(10, 12)
  const deliveries = await deliveriesOf(row.id)
  assert.equal(deliveries.length, 2, 'two matching messages in one poll are two arrivals, and a replay adds none')
  assert.deepEqual(deliveries.map((delivery) => (delivery.payload as { uidFrom: number }).uidFrom).sort(), [10, 11])
  assert.ok(row.reportThreadId && row.reportThreadId !== chat.id)
  assert.deepEqual(deliveries.map((delivery) => [delivery.status, delivery.runThreadId]),
    [['delivered', row.reportThreadId], ['delivered', row.reportThreadId]])
  const runs = await runsOf(row.id)
  assert.deepEqual(runs.map((run) => run.threadId), [row.reportThreadId],
    'the first runs there and the second waits behind it')
})

runDatabaseTest('a one-time watch the person moved wakes once, where it was moved to', async (t) => {
  const { prisma, chat, viewer, watchFor, arrive, deliveriesOf, runsOf } = await seedWatches(t)
  const { row } = await watchFor(false)
  const moved = await prisma.$transaction((tx) => moveConversationUpdates(tx, { actor: viewer,
    from: { sourceIds: [row.id] }, to: 'new' }))
  assert.equal(moved.kind, 'moved', JSON.stringify(moved))
  const { reportThreadId } = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: row.id } })
  assert.ok(reportThreadId && reportThreadId !== chat.id)
  await arrive(20)
  await arrive(21)
  assert.deepEqual((await deliveriesOf(row.id)).map((delivery) => delivery.runThreadId), [reportThreadId],
    'the second arrival finds the first wake in flight')
  assert.deepEqual((await runsOf(row.id)).map((run) => run.threadId), [reportThreadId])
})

runDatabaseTest('a wake waiting behind a busy conversation is in flight, and does not use up a one-time watch', async (t) => {
  const { prisma, agent, chat, expiry, announced, watchFor, reporting, arrive, deliveriesOf, runsOf, complete, answer,
    keepChatBusy, watchOf } = await seedWatches(t)
  const { row } = await watchFor(false)
  const busy = await keepChatBusy()
  await arrive(30)
  const [waiting] = await deliveriesOf(row.id)
  assert.ok(waiting)
  assert.equal(waiting.status, 'delivered')
  assert.deepEqual(await runsOf(row.id), [], 'the chat is busy, so the kickoff waits')
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { triggerDeliveryId: waiting.id } }), 1)

  assert.deepEqual(await readArrivalWatchWakes(prisma, row.id), { inFlight: true, acted: false })
  announced.length = 0
  assert.equal(await endArrivalWatchIfDue(expiry, row.id, new Date()), false)
  assert.equal(await endArrivalWatchIfDue(expiry, row.id, new Date('2100-01-01T00:00:00.000Z')), false,
    'even past its date it lets the waiting wake run')
  assert.deepEqual(announced, [])
  assert.deepEqual(await reporting(chat.id), [row.id])
  await arrive(31)
  assert.equal((await deliveriesOf(row.id)).length, 1, 'a second arrival does not wake it beside the first')

  // The chat is free: the waiting wake runs there, answers, and the sweep ends the watch on its arrival.
  const { principalUserId } = await prisma.runThreadPendingMessage.findFirstOrThrow({
    where: { triggerDeliveryId: waiting.id } })
  await complete(busy.id)
  const drained = await drainPendingThreadMessages(prisma, { agentId: agent.id, threadId: chat.id,
    ...(principalUserId ? { principalUserId } : {}) })
  const [run] = await runsOf(row.id)
  assert.ok(run)
  assert.deepEqual([run.id, run.threadId, run.triggerDeliveryId], [drained, chat.id, waiting.id])
  assert.deepEqual(await readArrivalWatchWakes(prisma, row.id), { inFlight: true, acted: false })
  await answer(run)
  await sweepArrivalWatches(expiry, { limit: 100 })
  assert.ok((await watchOf(row.id))?.arrivedAt)
})

runDatabaseTest('resuming a one-time watch discards the wake the pause overtook, and the watch goes on watching', async (t) => {
  const { prisma, expiry, watchFor, arrive, deliveriesOf, runsOf, complete, keepChatBusy, watchOf, scopeOf,
  } = await seedWatches(t)
  const { row } = await watchFor(false)
  const scope = scopeOf(row.id)
  const pauseAndResume = async () => {
    assert.equal((await pauseAgentTrigger(prisma, scope))?.status, 'paused')
    assert.equal((await resumeAgentTrigger(prisma, scope))?.status, 'active')
    assert.deepEqual(await readArrivalWatchWakes(prisma, row.id), { inFlight: false, acted: false })
    await sweepArrivalWatches(expiry, { limit: 100 })
    const watch = await watchOf(row.id)
    assert.ok(watch && !watch.endedAt && !watch.arrivedAt, 'nothing was told, so nothing arrived')
  }
  const busy = await keepChatBusy()
  await arrive(50)
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { triggerId: row.id } }), 1)
  await pauseAndResume()
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { triggerId: row.id } }), 0)
  assert.deepEqual((await deliveriesOf(row.id)).map((delivery) => delivery.status), ['skipped'])

  // The next arrival wakes it; a wake queued but not started yet is discarded the same way.
  await complete(busy.id)
  await arrive(51)
  assert.deepEqual((await runsOf(row.id)).map((run) => run.status), ['pending'])
  await pauseAndResume()
  assert.deepEqual((await runsOf(row.id)).map((run) => run.status), ['cancelled'])
  assert.deepEqual((await deliveriesOf(row.id)).map((delivery) => delivery.status), ['skipped', 'skipped'])

  // A wake that ran stays as it was: its delivery is history, not one the resume discards.
  await arrive(52)
  const [, ran] = await runsOf(row.id)
  assert.ok(ran)
  await complete(ran.id)
  await pauseAndResume()
  assert.deepEqual((await deliveriesOf(row.id)).map((delivery) => delivery.status), ['skipped', 'skipped', 'delivered'])
})

runDatabaseTest('a wake the worker picks up during the pause is discarded with its run, and the watch goes on watching', async (t) => {
  const { prisma, expiry, watchFor, arrive, deliveriesOf, runsOf, runOut, watchOf, scopeOf, pickUp,
  } = await seedWatches(t)
  const { row } = await watchFor(false)
  await arrive(70)
  const [overtaken] = await runsOf(row.id)
  assert.ok(overtaken)
  // Another watch's wake was drained into the same run: it never runs either.
  const other = await watchFor(false)
  const drained = await prisma.agentTriggerDelivery.create({ data: { triggerId: other.row.id, source: 'mailbox.events',
    dedupeKey: `event:${other.row.id}:drained`, status: 'delivered', payload: {}, launchRevision:
      (await prisma.agentTrigger.findUniqueOrThrow({ where: { id: other.row.id } })).launchRevision } })
  await prisma.run.update({ where: { id: overtaken.id }, data: { drainedTriggerDeliveryIds: { push: drained.id } } })

  assert.equal((await pauseAgentTrigger(prisma, scopeOf(row.id)))?.status, 'paused')
  assert.equal(await pickUp(overtaken.id), null)
  assert.deepEqual((await runsOf(row.id)).map((run) => run.status), ['cancelled'])
  for (const id of [row.id, other.row.id]) {
    assert.deepEqual((await deliveriesOf(id)).map(({ status, errorMessage }) => [status, errorMessage]),
      [['skipped', 'trigger_paused']])
    assert.deepEqual(await readArrivalWatchWakes(prisma, id), { inFlight: false, acted: false })
  }

  await prisma.agentTrigger.update({ where: { id: other.row.id }, data: { enabled: false } })

  // Resumed, the next arrival wakes it, and only once.
  assert.equal((await resumeAgentTrigger(prisma, scopeOf(row.id)))?.status, 'active')
  await arrive(71)
  await arrive(72)
  assert.deepEqual((await runsOf(row.id)).map((run) => run.status), ['cancelled', 'pending'])

  // Overtaken again and paused until its date: it ends, and nothing arrived.
  const [, next] = await runsOf(row.id)
  await pauseAgentTrigger(prisma, scopeOf(row.id))
  assert.equal(await pickUp(next!.id), null)
  await runOut(row.id)
  await sweepArrivalWatches(expiry, { limit: 100 })
  const ended = await watchOf(row.id)
  assert.ok(ended?.endedAt)
  assert.equal(ended.arrivedAt, undefined)
})

runDatabaseTest('a wake the person stopped counts as one that acted, also when the trigger is paused meanwhile', async (t) => {
  const { prisma, watchFor, arrive, deliveriesOf, runsOf, scopeOf, pickUp } = await seedWatches(t)
  const { row } = await watchFor(false)
  await arrive(75)
  const [run] = await runsOf(row.id)
  assert.ok(run)
  await prisma.run.update({ where: { id: run.id }, data: { cancelRequestedAt: new Date() } })
  await pauseAgentTrigger(prisma, scopeOf(row.id))
  assert.equal(await pickUp(run.id), null)
  assert.deepEqual((await deliveriesOf(row.id)).map((delivery) => delivery.status), ['delivered'])
  assert.deepEqual(await readArrivalWatchWakes(prisma, row.id), { inFlight: false, acted: true })
})

runDatabaseTest('a resume leaves the wake another run took meanwhile to that run', async (t) => {
  const { prisma, watchFor, arrive, deliveriesOf, runsOf, complete, keepChatBusy, scopeOf } = await seedWatches(t)
  const nothingMore = async () => undefined
  const stillInFlight = async (triggerId: string) => {
    assert.deepEqual((await deliveriesOf(triggerId)).map((delivery) => delivery.status), ['delivered'])
    assert.deepEqual(await readArrivalWatchWakes(prisma, triggerId), { inFlight: true, acted: false })
  }
  // A worker claims the queued run while the resume is under way.
  const claimed = await watchFor(false)
  await arrive(80)
  const [run] = await runsOf(claimed.row.id)
  assert.ok(run)
  const resumed = await whileItWaits(prisma, nothingMore, (tx) =>
    tx.run.update({ where: { id: run.id }, data: { status: 'running', startedAt: new Date() } }),
  () => resumeAgentTrigger(prisma, scopeOf(claimed.row.id)))
  assert.equal(resumed?.status, 'active')
  assert.deepEqual((await runsOf(claimed.row.id)).map((row) => row.status), ['running'])
  await stillInFlight(claimed.row.id)
  await complete(run.id)
  await prisma.agentTrigger.update({ where: { id: claimed.row.id }, data: { enabled: false } })

  // A chat turn takes the waiting kickoff while the resume is under way.
  const waiting = await watchFor(false)
  const busy = await keepChatBusy()
  await arrive(81)
  const [delivery] = await deliveriesOf(waiting.row.id)
  assert.ok(delivery)
  await whileItWaits(prisma, nothingMore, async (tx) => {
    await tx.runThreadPendingMessage.deleteMany({ where: { triggerDeliveryId: delivery.id } })
    await tx.run.update({ where: { id: busy.id }, data: { drainedTriggerDeliveryIds: { push: delivery.id } } })
  }, () => resumeAgentTrigger(prisma, scopeOf(waiting.row.id)))
  await stillInFlight(waiting.row.id)
})

runDatabaseTest('a resume and a drain that discard the same waiting wakes wait for each other, never in a circle', async (t) => {
  const { prisma, agent, chat, watchFor, arrive, deliveriesOf, complete, keepChatBusy, scopeOf } = await seedWatches(t)
  const watches = [await watchFor(false), await watchFor(false), await watchFor(false)]
  const busy = await keepChatBusy()
  await arrive(90)
  const wakes = (await Promise.all(watches.map(async ({ row }) => (await deliveriesOf(row.id))[0]!)))
    .sort((left, right) => left.id < right.id ? -1 : 1)
  const [first, low, high] = [wakes[0]!, wakes[1]!, wakes[2]!]
  for (const wake of wakes) await pauseAgentTrigger(prisma, scopeOf(wake.triggerId))
  const waiting = (id: string) => ({ where: { triggerDeliveryId: id } })
  const { principalUserId } = await prisma.runThreadPendingMessage.findFirstOrThrow(waiting(first.id))

  // As a drain does: settle the delivery, then delete the message that carried it.
  const resumed = await whileItWaits(prisma, (tx) => tx.runThreadPendingMessage.deleteMany(waiting(first.id)), (tx) =>
    tx.agentTriggerDelivery.update({ where: { id: first.id }, data: { status: 'skipped', errorMessage: 'trigger_paused' } }),
  () => resumeAgentTrigger(prisma, scopeOf(first.triggerId)))
  assert.equal(resumed?.status, 'active')

  // As anything that discards wakes does: their deliveries by id. The drain goes by id too, whichever waited first.
  await prisma.$executeRaw`UPDATE run_thread_pending_messages SET seq = nextval('run_thread_pending_messages_seq_seq')
    WHERE trigger_delivery_id = ${low.id}::uuid`
  await complete(busy.id)
  const lock = (id: string) => (tx: Prisma.TransactionClient) =>
    tx.$queryRaw`SELECT id FROM agent_trigger_deliveries WHERE id = ${id}::uuid FOR NO KEY UPDATE`
  assert.equal(await whileItWaits(prisma, lock(high.id), lock(low.id), () => drainPendingThreadMessages(prisma,
    { agentId: agent.id, threadId: chat.id, ...(principalUserId ? { principalUserId } : {}) })), null)
  for (const wake of wakes) {
    assert.deepEqual((await deliveriesOf(wake.triggerId)).map(({ status, errorMessage }) => [status, errorMessage]),
      [['skipped', 'trigger_paused']])
    assert.equal(await prisma.runThreadPendingMessage.count(waiting(wake.id)), 0)
  }
})

runDatabaseTest('a watch past its date whose wake still waits takes no place in the sweep from one that can end', async (t) => {
  const { prisma, expiry, watchFor, arrive, keepChatBusy, runOut, watchOf } = await seedWatches(t)
  const waiting = await watchFor(false)
  await keepChatBusy()
  await arrive(60)
  const due = await watchFor(true)
  // Ahead of every other watch in the shared database, the waiting one first.
  for (const [{ row }, first] of [[waiting, '2000-01-01'], [due, '2000-01-02']] as const) {
    await runOut(row.id)
    await prisma.$executeRaw`UPDATE agent_triggers SET updated_at = ${new Date(first)} WHERE id = ${row.id}::uuid`
  }
  await sweepArrivalWatches(expiry, { limit: 1 })
  assert.ok((await watchOf(due.row.id))?.endedAt)
  assert.equal((await watchOf(waiting.row.id))?.endedAt, undefined)
})

runDatabaseTest('a retried one-time wake claims the watch again, waits its turn, and stops with the watch', async (t) => {
  const { prisma, chat, expiry, announced, watchFor, arrival, arrive, runsOf, complete, answer } = await seedWatches(t)
  const { row } = await watchFor(false)
  const failed = async (uid: number) => {
    const { launchRevision } = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: row.id } })
    return prisma.agentTriggerDelivery.create({ data: { triggerId: row.id, launchRevision, source: 'mailbox.events',
      dedupeKey: `event:${row.id}:retry:uid:${uid}`, status: 'failed', retryCount: 1, runThreadId: chat.id,
      nextRetryAt: new Date(Date.now() + 60_000),
      payload: { ...arrival(uid), eventType: 'comms.email.received' } } })
  }
  const retry = async (delivery: Awaited<ReturnType<typeof failed>>) => {
    await reattemptTriggerDelivery(prisma, { triggerId: row.id, type: 'event', source: 'mailbox.events',
      payload: delivery.payload, dedupeKey: delivery.dedupeKey!, reuseDeliveryId: delivery.id,
      retryLeaseUntil: delivery.nextRetryAt!, retryCount: delivery.retryCount,
      visibilityRevision: delivery.visibilityRevision })
    return prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: delivery.id } })
  }
  const first = await failed(40)
  const second = await failed(41)
  await arrive(42)
  const [live] = await runsOf(row.id)
  assert.ok(live)

  const refused = await retry(first)
  assert.deepEqual([refused.status, refused.nextRetryAt, refused.retryCount], ['failed', first.nextRetryAt, 1],
    'a wake is in flight, so the delivery keeps its lease for a later poll')
  assert.equal((await runsOf(row.id)).length, 1)

  await complete(live.id)
  assert.equal((await retry(first)).status, 'delivered', 'the earlier wake ended quietly; its own failure is no obstacle')
  const runs = await runsOf(row.id)
  assert.equal(runs.length, 2)
  const answering = runs.find((run) => run.triggerDeliveryId === first.id)!

  // It answers: the watch is spent, the sweep ends it, and the other retry stops with it.
  await answer(answering)
  const spent = await retry(second)
  assert.deepEqual([spent.status, spent.nextRetryAt], ['failed', second.nextRetryAt])
  announced.length = 0
  assert.equal(await endArrivalWatchIfDue(expiry, row.id, new Date()), true)
  assert.deepEqual(announced, [{ event: 'conversation.updated', threadId: chat.id }], 'an answered watch is announced too')
  const ended = readArrivalWatch((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: row.id } })).config)
  assert.ok(ended?.endedAt && ended.arrivedAt)
  const stopped = await retry(second)
  assert.deepEqual([stopped.status, stopped.nextRetryAt], ['failed', null], 'no poll picks it up again')
  assert.equal((await runsOf(row.id)).length, 2)
})

runDatabaseTest('a watch paused or stopped on a problem stays until its date, then ends without a word', async (t) => {
  const { prisma, home, chat, expiry, announced, watchFor, reporting, runOut, watchOf } = await seedWatches(t)
  for (const status of ['paused', 'error', 'needs_reauthorization'] as const) {
    const { row } = await watchFor(false)
    // Every one of them is switched off, as the pause and the health transition write it.
    await prisma.agentTrigger.update({ where: { id: row.id }, data: { enabled: false, status } })
    announced.length = 0
    await sweepArrivalWatches(expiry, { limit: 100 })
    assert.deepEqual(await reporting(chat.id), [row.id], `${status}: before its date it can still be resumed or moved`)
    assert.deepEqual(announced, [])

    await runOut(row.id)
    await sweepArrivalWatches(expiry, { limit: 100 })
    assert.ok((await watchOf(row.id))?.endedAt, status)
    const settled = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: row.id } })
    assert.deepEqual([settled.enabled, settled.status], [false, status])
    assert.deepEqual(await reporting(chat.id), [])
    assert.deepEqual(announced, [{ event: 'conversation.updated', threadId: chat.id }])
    assert.equal(await prisma.message.count({ where: { thread: { channelId: home.channelId },
      metadata: { path: ['arrivalWatch', 'triggerId'], equals: row.id } } }), 0, `${status}: nothing is said`)
  }
})
