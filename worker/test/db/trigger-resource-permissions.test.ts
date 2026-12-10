import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { TestContext } from 'node:test'

import { claimThreadRunOrPend, drainPendingThreadMessages, resolveChannelOwningTeamId } from '@nessie/db'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createAgentTrigger } from '@nessie/team-admin'
import { PrismaClient } from '@prisma/client'

import { seedAdmittedChat } from '../../../packages/db/test/chat-launch-fixture.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { sweepDueScheduledTriggers } from '../../src/control/trigger-scheduler.js'
import { dispatchWebhookTrigger } from '../../src/control/trigger-webhook.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import { ACCESS_DENIED_MESSAGE } from '../../src/run/pa-tools/knowledge-page-gate.js'
import { runKbPageReadTool } from '../../src/run/pa-tools/knowledge.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { seedScope } from '../../test-harness/pipeline.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

const PRIVATE_TEXT = 'Private fixture document contents'
const SHARED_TEXT = 'Shared fixture document contents'
const occurrence = new Date('2020-01-01T09:00:00.000Z')
type TriggerType = 'scheduled' | 'webhook' | 'event'
type Visibility = 'private' | 'team'

const setup = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const scope = await seedScope(prisma, 'trigger-resources')
  const author = await prisma.user.create({ data: { displayName: 'Fixture document author' } })
  t.after(async () => {
    try {
      await prisma.queueJob.deleteMany({ where: {
        payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: scope.organizationId },
      } })
      await prisma.organization.delete({ where: { id: scope.organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [scope.userId, author.id] } } })
    } finally {
      await prisma.$disconnect()
    }
  })
  await prisma.project.update({ where: { id: scope.projectId }, data: { teamId: scope.teamId } })
  await prisma.agent.update({ where: { id: scope.agentId }, data: { agentKind: 'shared', visibility: 'team' } })
  await prisma.agentBinding.create({ data: { agentId: scope.agentId, channelId: scope.channelId } })
  await prisma.organizationMember.create({
    data: { organizationId: scope.organizationId, role: 'member', userId: author.id },
  })
  await prisma.teamMember.create({ data: { teamId: scope.teamId, role: 'member', userId: author.id } })

  const tenant = { organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId }
  const userActor = (userId: string) => AuthorizedActionContextSchema.parse({
    actor: { actorId: userId, actorType: 'user' },
    tenant,
    actionContext: { requestId: randomUUID() },
  })
  const owner = userActor(scope.userId)
  const launchOrigin = { ...tenant, userId: scope.userId }
  const admission = localFixtureAdmission(prisma)
  const bytes = Buffer.from(`# Fixture\n\n${PRIVATE_TEXT}\n`)
  const attachment = await prisma.attachment.create({ data: {
    filename: 'fixture.md', kind: 'file', mime: 'text/markdown', organizationId: scope.organizationId,
    sizeBytes: BigInt(bytes.byteLength), storageKey: `fixture/${randomUUID()}`, uploaderId: author.id,
  } })
  const openStream: FileService['openStream'] = async (id, organizationId) =>
    id === attachment.id && organizationId === scope.organizationId
      ? { attachment, stream: Readable.from([bytes]) }
      : null
  const documents = createNativeKnowledgeProvider(prisma, {
    readMarkdownAttachment: async (id, organizationId) => (await openStream(id, organizationId))?.stream ?? null,
  })
  const privateSpace = await documents.createSpace({
    ...tenant, createdBy: author.id, memberUserIds: [scope.userId],
    name: 'Private fixture space', visibility: 'private',
  })
  const privatePage = await documents.createPage({
    ...tenant, attachmentId: attachment.id, authorId: author.id, authorType: 'user', createdBy: author.id,
    kind: 'file', spaceId: privateSpace.id, title: attachment.filename,
  })
  const sharedSpace = await documents.createSpace({
    ...tenant, createdBy: author.id, name: 'Shared fixture space', visibility: 'project',
  })
  const sharedPage = await documents.createPage({
    ...tenant, authorId: author.id, authorType: 'user', body: `<p>${SHARED_TEXT}</p>`, createdBy: author.id,
    spaceId: sharedSpace.id, title: 'Shared fixture page',
  })
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } })
  const owningTeamId = await resolveChannelOwningTeamId(prisma, {
    channelId: channel.id, organizationId: channel.organizationId,
  })
  assert.equal(owningTeamId, scope.teamId)

  const fire = async (threadId: string, type: TriggerType, visibility: Visibility) => {
    const eventType = `fixture.${randomUUID()}`
    const trigger = await createAgentTrigger(prisma, scope.agentId, {
      type, visibility, targetChannelId: scope.channelId, targetThreadId: threadId,
      ...(type === 'event' ? { config: { events: [eventType] } } : {}),
      ...(type === 'scheduled' ? {
        config: { cron: '0 9 * * *', timezone: 'UTC' }, nextRunAt: occurrence.toISOString(),
      } : {}),
    }, { actorContext: owner, launchOrigin })
    assert.ok(trigger, `${type} ${visibility} create`)
    assert.equal(trigger.visibility, visibility)
    const dedupeKey = randomUUID()
    if (type === 'scheduled') {
      await sweepDueScheduledTriggers(prisma, { now: occurrence, limit: 1, humanAuthorityAdmission: admission })
    } else if (type === 'webhook') {
      const { launchRevision } = await prisma.agentTrigger.findUniqueOrThrow({
        where: { id: trigger.id }, select: { launchRevision: true },
      })
      await dispatchWebhookTrigger(prisma, { triggerId: trigger.id, launchRevision, dedupeKey, payload: {} }, admission)
    } else {
      await dispatchEventTriggers(prisma, {
        actorContext: userActor(author.id), dedupeKey, eventType, source: 'events', payload: {},
      }, {}, admission)
    }
    const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: trigger.id } })
    assert.equal(delivery.status, 'delivered', `${type} ${visibility} delivery`)
    return delivery
  }

  const queuedPayload = async (runId: string) => RunExecuteJobPayloadSchema.parse(
    (await prisma.queueJob.findFirstOrThrow({ where: {
      topic: 'run.execute', payload: { path: ['runId'], equals: runId },
    } })).payload,
  )
  const assertResources = async (runId: string, visibility: Visibility, canReadPrivate: boolean) => {
    const payload = await queuedPayload(runId)
    const { actorContext } = payload
    assert.equal(actorContext.actor.actorType, 'agent')
    assert.equal(actorContext.actor.actorId, scope.agentId)
    assert.equal(actorContext.tenant.teamId, scope.teamId)
    assert.equal(actorContext.actionContext.effectiveUserId, visibility === 'private' ? scope.userId : undefined)
    assert.deepEqual(actorContext.actionContext.authorizerOrigin, visibility === 'team' ? launchOrigin : undefined)
    const authority = await createWorkerHumanAuthority({ prisma, humanAuthorityAdmission: admission }, actorContext)()
    assert.equal(authority.status, visibility === 'private' ? 'allowed' : 'machine')
    const context = {
      actorContext, agentId: scope.agentId, agentKind: 'shared', prisma, toolCallId: null,
      channel: { ...channel, organizationId: actorContext.tenant.organizationId, owningTeamId },
      run: { id: payload.runId, interactive: payload.interactive, messageId: payload.messageId,
        threadId: payload.threadId, batchMessageIds: payload.batchMessageIds },
      realtimeTransport: { publishDocumentEphemeral: async () => undefined },
    } as unknown as BuiltinToolRuntimeContext
    let storageReads = 0
    const openRunFile: FileService['openStream'] = (...args) => {
      storageReads++
      return openStream(...args)
    }
    const read = async (pageId: string) => (await runKbPageReadTool(
      context, { pageId }, { files: { openStream: openRunFile } },
    )).outputPreview
    const result = await read(privatePage.id)
    if (canReadPrivate) assert.ok(result.includes(PRIVATE_TEXT), result)
    else assert.equal(result, ACCESS_DENIED_MESSAGE)
    assert.equal(storageReads, canReadPrivate ? 1 : 0)
    const shared = await read(sharedPage.id)
    assert.ok(shared.includes(SHARED_TEXT), shared)
  }
  return { prisma, scope, owner, fire, queuedPayload, assertResources, privateSpaceId: privateSpace.id }
}

for (const type of ['scheduled', 'webhook', 'event'] as const) {
  runDatabaseTest(`${type} resource access follows the saved origin and the current document grant`, async (t) => {
    const s = await setup(t)
    if (type === 'scheduled') await assertGlobalQueuesQuiet(s.prisma)
    const queuedRun = async (visibility: Visibility) => {
      const thread = await s.prisma.thread.create({ data: { channelId: s.scope.channelId } })
      const delivery = await s.fire(thread.id, type, visibility)
      return s.prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: delivery.id } })
    }
    await s.assertResources((await queuedRun('private')).id, 'private', true)
    await s.assertResources((await queuedRun('team')).id, 'team', false)
    const awaitingRead = await queuedRun('private')
    await s.prisma.knowledgeSpaceMember.delete({ where: {
      spaceId_userId: { spaceId: s.privateSpaceId, userId: s.scope.userId },
    } })
    await s.assertResources(awaitingRead.id, 'private', false)
  })
}

runDatabaseTest('busy threads drain each trigger with its own authority between ordinary FIFO batches', async (t) => {
  const s = await setup(t)
  const { agentId, channelId, userId } = s.scope
  const { id: threadId } = await s.prisma.thread.create({ data: { channelId } })
  const busy = await s.prisma.run.create({ data: { agentId, threadId, status: 'running' } })
  const pendChat = (text: string) => s.prisma.$transaction(async (tx) => {
    const message = await tx.message.create({ data: { content: text, role: 'user', userId, threadId } })
    const { delivery } = await seedAdmittedChat(tx, {
      actorContext: s.owner, agentId, channelId, threadId, messageId: message.id })
    const claim = await claimThreadRunOrPend(tx, { agentId, threadId, pending: {
      ...delivery, actorContext: s.owner, channelId, interactive: true, messageId: message.id,
    } })
    assert.equal(claim, 'pended')
    return message.id
  })
  const firstBatch = [await pendChat('First chat turn'), await pendChat('Second chat turn')]
  const privateDelivery = await s.fire(threadId, 'webhook', 'private')
  const teamDelivery = await s.fire(threadId, 'webhook', 'team')
  const lastBatch = [await pendChat('Third chat turn'), await pendChat('Fourth chat turn')]
  const slot = { agentId, threadId }
  assert.equal(await drainPendingThreadMessages(s.prisma, slot), null)
  const pending = await s.prisma.runThreadPendingMessage.findMany({
    where: { threadId, triggerDeliveryId: { not: null } }, orderBy: { seq: 'asc' },
  })
  assert.deepEqual(pending.map((row) => row.triggerDeliveryId), [privateDelivery.id, teamDelivery.id])
  assert.equal(await s.prisma.run.count({ where: { threadId } }), 1)
  const finish = (id: string) => s.prisma.run.update({ where: { id }, data: { status: 'completed' } })
  await finish(busy.id)

  const next = async () => {
    const id = await drainPendingThreadMessages(s.prisma, slot)
    assert.ok(id, 'the next pending row or batch gets a run')
    return { run: await s.prisma.run.findUniqueOrThrow({ where: { id } }), payload: await s.queuedPayload(id) }
  }
  const assertChatBatch = async (messageIds: string[]) => {
    const { run, payload } = await next()
    assert.equal(run.triggerDeliveryId, null)
    assert.deepEqual(run.drainedTriggerDeliveryIds, [])
    assert.deepEqual(run.drainedMessageIds, messageIds)
    assert.deepEqual(payload.batchMessageIds, messageIds)
    assert.equal(payload.messageId, messageIds.at(-1))
    assert.equal(payload.actorContext.actor.actorId, userId)
    assert.equal(payload.interactive, true)
    await finish(run.id)
  }
  await assertChatBatch(firstBatch)
  for (const [index, delivery] of [privateDelivery, teamDelivery].entries()) {
    const { run, payload } = await next()
    assert.equal(run.triggerDeliveryId, delivery.id)
    assert.equal(run.triggerId, delivery.triggerId)
    assert.deepEqual(run.drainedTriggerDeliveryIds, [delivery.id])
    assert.deepEqual(run.drainedMessageIds, [payload.messageId])
    assert.equal(payload.messageId, pending[index]?.messageId)
    assert.deepEqual(payload.batchMessageIds, [payload.messageId])
    await s.assertResources(run.id, index === 0 ? 'private' : 'team', index === 0)
    await finish(run.id)
  }
  await assertChatBatch(lastBatch)
  assert.equal(await drainPendingThreadMessages(s.prisma, slot), null)
  assert.equal(await s.prisma.runThreadPendingMessage.count({ where: { threadId } }), 0)
})
