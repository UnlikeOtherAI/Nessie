import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { TriggerEventDispatchJobPayloadSchema, TriggerWebhookDispatchJobPayloadSchema } from '@nessie/schemas'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { dispatchWebhookTrigger } from '../../src/control/trigger-webhook.js'
import { claimThreadRunOrPend, drainPendingThreadMessages } from '@nessie/db'
import { seedAdmittedChat } from '../../../packages/db/test/chat-launch-fixture.js'
import { SHARED_TEXT, setupTriggerResources as setup } from './trigger-resource-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

type Visibility = 'private' | 'team'

for (const type of ['scheduled', 'webhook', 'event'] as const) {
  runDatabaseTest(`${type} resource access follows the saved origin and the current document grant`, async (t) => {
    const s = await setup(t)
    if (type === 'scheduled') await assertGlobalQueuesQuiet(s.prisma)
    const { triggerResourceApi } = await import('../../../api/test/fixtures/trigger-resource-api.js')
    const api = await triggerResourceApi(t, s.scope, s.authorId)
    const runs = new Set<string>()
    const deliveries = new Set<string>()
    const fireIngress = async (threadId: string, visibility: Visibility) => {
      if (type === 'scheduled') return s.fire(threadId, type, visibility)
      const { trigger, eventType } = await s.createTrigger(threadId, type, visibility)
      const key = randomUUID()
      const idempotencyKey = type === 'webhook' ? await api.webhook(trigger.id, key) : await api.publish(eventType, key)
      s.ingressKeys.push(idempotencyKey)
      const job = await s.prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey } })
      if (type === 'webhook') {
        assert.equal(job.topic, 'trigger.webhook.dispatch')
        const payload = TriggerWebhookDispatchJobPayloadSchema.parse(job.payload)
        assert.ok(payload.eventPosition)
        await dispatchWebhookTrigger(s.prisma, payload, s.admission)
      } else {
        assert.equal(job.topic, 'trigger.event.dispatch')
        const payload = TriggerEventDispatchJobPayloadSchema.parse(job.payload)
        assert.equal(payload.actorContext.actor.actorId, s.authorId)
        assert.ok(payload.eventPosition)
        await dispatchEventTriggers(s.prisma, payload, {}, s.admission, job.id)
      }
      return s.prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: trigger.id } })
    }
    const queuedRun = async (visibility: Visibility) => {
      const thread = await s.prisma.thread.create({ data: { channelId: s.scope.channelId } })
      const delivery = await fireIngress(thread.id, visibility)
      assert.equal(delivery.status, 'delivered')
      const run = await s.prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: delivery.id } })
      assert.equal(run.threadId, thread.id)
      assert.equal(run.triggerId, delivery.triggerId)
      assert.ok(!runs.has(run.id) && !deliveries.has(delivery.id))
      runs.add(run.id)
      deliveries.add(delivery.id)
      return { delivery, run }
    }
    for (const state of ['allowed', 'autonomous', 'revoked'] as const) {
      const visibility = state === 'autonomous' ? 'team' : 'private'
      const { run, delivery } = await queuedRun(visibility)
      if (state === 'revoked') await s.prisma.knowledgeSpaceMember.delete({ where: {
        spaceId_userId: { spaceId: s.privateSpaceId, userId: s.scope.userId },
      } })
      const worker = await s.assertResources(run.id, visibility, state === 'allowed')
      if (visibility === 'team') await api.checkAgentCredentialScope(s.sharedPage.id)
      const apiStatus = visibility === 'private' ? {
        shared: await api.read(s.sharedPage.id, SHARED_TEXT, true),
        restricted: await api.read(s.restrictedPage.id, s.restrictedText, state === 'allowed'),
      } : null
      t.diagnostic(JSON.stringify({ type, state, runId: run.id, deliveryId: delivery.id,
        teamId: s.scope.teamId, worker,
        sharedPageId: s.sharedPage.id, restrictedPageId: s.restrictedPage.id, apiStatus }))
    }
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
