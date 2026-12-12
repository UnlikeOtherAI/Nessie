import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { TestContext } from 'node:test'

import { resolveChannelOwningTeamId } from '@nessie/db'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import {
  AuthorizedActionContextSchema, RunExecuteJobPayloadSchema,
  TriggerEventDispatchJobPayloadSchema, TriggerWebhookDispatchJobPayloadSchema,
} from '@nessie/schemas'
import { createAgentTrigger } from '@nessie/team-admin'
import { PrismaClient } from '@prisma/client'

import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { sweepDueScheduledTriggers } from '../../src/control/trigger-scheduler.js'
import { dispatchWebhookTrigger } from '../../src/control/trigger-webhook.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { sourceReceiptFromSink } from '../../src/run/execute/context-source-receipt.js'
import { ACCESS_DENIED_MESSAGE } from '../../src/run/pa-tools/knowledge-page-gate.js'
import { runKbPageReadTool } from '../../src/run/pa-tools/knowledge.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { seedScope } from '../../test-harness/seed-scope.js'

export const PRIVATE_TEXT = 'Private fixture document contents'
export const SHARED_TEXT = 'Shared fixture document contents'
const occurrence = new Date('2020-01-01T09:00:00.000Z')
type TriggerType = 'scheduled' | 'webhook' | 'event'
type Visibility = 'private' | 'team'
type TriggerIntake = Pick<
  Awaited<ReturnType<typeof import('../../../api/test/fixtures/trigger-resource-api.js').triggerResourceApi>>,
  'publish' | 'webhook'
>

export const setupTriggerResources = async (
  t: TestContext,
  options: { traceableRestrictedSpace?: boolean; prisma?: PrismaClient; restrictedText?: string } = {},
) => {
  const prisma = options.prisma ?? new PrismaClient()
  const scope = await seedScope(prisma, 'trigger-resources', 'member')
  const author = await prisma.user.create({ data: { displayName: 'Fixture document author' } })
  const ingressKeys: string[] = []
  const extraUserIds: string[] = []
  t.after(async () => {
    try {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: ingressKeys } } })
      await prisma.queueJob.deleteMany({ where: {
        payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: scope.organizationId },
      } })
      await prisma.organization.delete({ where: { id: scope.organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [scope.userId, author.id, ...extraUserIds] } } })
    } finally {
      if (!options.prisma) await prisma.$disconnect()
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
    name: 'Restricted fixture space',
    ...(options.traceableRestrictedSpace
      ? { visibility: 'channel', channelId: scope.channelId }
      : { visibility: 'private' }),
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
  const restrictedText = options.restrictedText ?? 'Restricted ordinary-page fixture'
  const restrictedPage = await documents.createPage({
    ...tenant, authorId: author.id, authorType: 'user', createdBy: author.id,
    spaceId: privateSpace.id, body: `<p>${restrictedText}</p>`, title: 'Restricted page',
  })
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } })
  const owningTeamId = await resolveChannelOwningTeamId(prisma, {
    channelId: channel.id, organizationId: channel.organizationId,
  })
  assert.equal(owningTeamId, scope.teamId)

  const createTrigger = async (
    threadId: string, type: TriggerType | 'interval', visibility: Visibility, oneOff = false,
  ) => {
    const eventType = `fixture.${randomUUID()}`
    const trigger = await createAgentTrigger(prisma, scope.agentId, {
      type, visibility, targetChannelId: scope.channelId, targetThreadId: threadId,
      ...(type === 'event' ? { config: { events: [eventType] } } : {}),
      ...(type === 'scheduled' ? {
        config: { cron: '0 9 * * *', timezone: 'UTC', ...(oneOff ? { mode: 'once' } : {}) },
        nextRunAt: occurrence.toISOString(),
      } : {}),
      ...(type === 'interval' ? {
        config: { interval_minutes: 30 }, nextRunAt: occurrence.toISOString(),
      } : {}),
    }, { actorContext: owner, launchOrigin })
    assert.ok(trigger, `${type} ${visibility} create`)
    assert.equal(trigger.visibility, visibility)
    return { trigger, eventType }
  }

  const fire = async (threadId: string, type: 'scheduled' | 'webhook', visibility: Visibility) => {
    const { trigger } = await createTrigger(threadId, type, visibility)
    const dedupeKey = randomUUID()
    if (type === 'scheduled') {
      await sweepDueScheduledTriggers(prisma, { now: occurrence, limit: 1, humanAuthorityAdmission: admission })
    } else {
      const { launchRevision } = await prisma.agentTrigger.findUniqueOrThrow({
        where: { id: trigger.id }, select: { launchRevision: true },
      })
      await dispatchWebhookTrigger(prisma, { triggerId: trigger.id, launchRevision, dedupeKey, payload: {} }, admission)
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
  const fireIngress = async (
    api: TriggerIntake, threadId: string, type: TriggerType, visibility: Visibility, key: string = randomUUID(),
  ) => {
    if (type === 'scheduled') return fire(threadId, type, visibility)
    const { trigger, eventType } = await createTrigger(threadId, type, visibility)
    const idempotencyKey = type === 'webhook' ? await api.webhook(trigger.id, key) : await api.publish(eventType, key)
    ingressKeys.push(idempotencyKey)
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey } })
    if (type === 'webhook') {
      assert.equal(job.topic, 'trigger.webhook.dispatch')
      const payload = TriggerWebhookDispatchJobPayloadSchema.parse(job.payload)
      assert.ok(payload.eventPosition)
      await dispatchWebhookTrigger(prisma, payload, admission)
    } else {
      assert.equal(job.topic, 'trigger.event.dispatch')
      const payload = TriggerEventDispatchJobPayloadSchema.parse(job.payload)
      assert.equal(payload.actorContext.actor.actorId, author.id)
      assert.ok(payload.eventPosition)
      await dispatchEventTriggers(prisma, payload, {}, admission, job.id)
    }
    return prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: trigger.id } })
  }
  const assertResources = async (runId: string, visibility: Visibility, canReadPrivate: boolean, manual = false) => {
    const payload = await queuedPayload(runId)
    const { actorContext } = payload
    assert.equal(actorContext.actor.actorType, manual ? 'user' : 'agent')
    assert.equal(actorContext.actor.actorId, manual ? scope.userId : scope.agentId)
    assert.equal(actorContext.tenant.teamId, scope.teamId)
    const effectiveUser = actorContext.actionContext.effectiveUserId
      ?? (actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : undefined)
    assert.equal(effectiveUser, visibility === 'private' ? scope.userId : undefined)
    assert.deepEqual(actorContext.actionContext.authorizerOrigin, visibility === 'team' ? launchOrigin : undefined)
    const authority = await createWorkerHumanAuthority({ prisma, humanAuthorityAdmission: admission }, actorContext)()
    assert.equal(authority.status, visibility === 'private' ? 'allowed' : 'machine')
    const consumedSources = createConsumedSourceSink()
    const context = {
      actorContext, consumedSources, agentId: scope.agentId, agentKind: 'shared', prisma, toolCallId: null,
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
    const restricted = await read(restrictedPage.id)
    if (canReadPrivate) assert.ok(restricted.includes(restrictedText), restricted)
    else assert.equal(restricted, ACCESS_DENIED_MESSAGE)
    const shared = await read(sharedPage.id)
    assert.ok(shared.includes(SHARED_TEXT), shared)
    return { storageReads, actorId: actorContext.actor.actorId, authority: authority.status,
      effectiveUserId: actorContext.actionContext.effectiveUserId ?? null,
      requestId: actorContext.actionContext.requestId,
      outputs: { shared, restricted, attachment: result },
      sourceReceipt: sourceReceiptFromSink(runId, consumedSources) }
  }
  return { prisma, scope, owner, ingressKeys, extraUserIds, createTrigger, admission, authorId: author.id,
    sharedPage, restrictedPage, restrictedText, fire, fireIngress, queuedPayload, assertResources,
    restrictedSpace: privateSpace, privateSpaceId: privateSpace.id, occurrence, privatePage, attachment, bytes }
}
