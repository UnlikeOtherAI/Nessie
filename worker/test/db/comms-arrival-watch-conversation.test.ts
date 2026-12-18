import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { AuthorizedActionContextSchema, readArrivalWatch, TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { ensurePersonalAssistantHome } from '@nessie/team-admin'
import { listConversationSources, moveConversationUpdates } from '@nessie/team-admin/agent-source-conversation'

import { endArrivalWatchIfDue, sweepArrivalWatches } from '../../src/control/arrival-watch-expiry.js'
import { readArrivalWatchWakes } from '../../src/control/arrival-watch-gate.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { reattemptTriggerDelivery } from '../../src/control/trigger-retry-dispatch.js'
import { runStopWatchTool, runWatchForTool } from '../../src/run/watch-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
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
  const expiry = { prisma, realtimeTransport: context.realtimeTransport }
  return { prisma, agent, home, chat, viewer, context, expiry, announced, watchFor, reporting, arrival, arrive,
    deliveriesOf, runsOf, complete }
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
  const { prisma, agent, chat, expiry, announced, watchFor, reporting, arrive, deliveriesOf, runsOf,
  } = await seedWatches(t)
  const { row } = await watchFor(false)
  await prisma.run.create({ data: { agentId: agent.id, threadId: chat.id, status: 'running' } })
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
})

runDatabaseTest('a retried one-time wake claims the watch again, waits its turn, and stops with the watch', async (t) => {
  const { prisma, chat, expiry, announced, watchFor, arrival, arrive, runsOf, complete } = await seedWatches(t)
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
  await prisma.message.create({ data: { threadId: chat.id, role: 'assistant', content: 'Montage replied.',
    clientMessageId: `run-reply:${answering.id}` } })
  await complete(answering.id)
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

runDatabaseTest('a paused watch stays until its date, then ends without a word', async (t) => {
  const { prisma, home, chat, expiry, announced, watchFor, reporting } = await seedWatches(t)
  const { row } = await watchFor(false)
  await prisma.agentTrigger.update({ where: { id: row.id }, data: { enabled: false, status: 'paused' } })
  announced.length = 0
  await sweepArrivalWatches(expiry, { limit: 100 })
  assert.deepEqual(await reporting(chat.id), [row.id], 'before its date it can still be resumed or moved')
  assert.deepEqual(announced, [])

  const config = row.config as Prisma.JsonObject
  await prisma.agentTrigger.update({ where: { id: row.id }, data: { config: { ...config,
    watch: { ...(config['watch'] as Prisma.JsonObject), until: new Date(Date.now() - 1_000).toISOString() } } } })
  await sweepArrivalWatches(expiry, { limit: 100 })
  const settled = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: row.id } })
  assert.ok(readArrivalWatch(settled.config)?.endedAt)
  assert.deepEqual([settled.enabled, settled.status], [false, 'paused'])
  assert.deepEqual(await reporting(chat.id), [])
  assert.deepEqual(announced, [{ event: 'conversation.updated', threadId: chat.id }])
  assert.equal(await prisma.message.count({ where: { thread: { channelId: home.channelId },
    metadata: { path: ['arrivalWatch', 'triggerId'], equals: row.id } } }), 0, 'the person paused it, so nothing is said')
})
