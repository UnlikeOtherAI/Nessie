import assert from 'node:assert/strict'
import { TriggerWebhookDispatchJobPayloadSchema } from '@nessie/schemas'
import type { triggerResourceApi } from '../../api/test/fixtures/trigger-resource-api.js'
import { failFirstDispatchTransaction } from '../test/db/trigger-dispatch-failure.js'
import type { setupTriggerResources } from '../test/db/trigger-resource-fixture.js'
import { retryFailedTriggerDeliveries } from '../src/control/trigger-delivery-retry.js'
import { reattemptTriggerDelivery } from '../src/control/trigger-retry-dispatch.js'
import { sweepDueScheduledTriggers } from '../src/control/trigger-scheduler.js'
import { dispatchWebhookTrigger } from '../src/control/trigger-webhook.js'
import { sweepPendingThreadMessages } from '../src/run/thread-serialization.js'

export type TriggerFixture = Awaited<ReturnType<typeof setupTriggerResources>>
export type TriggerApi = Awaited<ReturnType<typeof triggerResourceApi>>

export async function fireBulkTrigger(
  s: TriggerFixture, api: TriggerApi, entry: string, threadId: string, occurrenceKey: string,
  observeStage: (stage: string, value: Record<string, unknown>) => Promise<void>,
) {
  const { prisma, admission } = s
  const fireWhileBusy = async (fire: () => Promise<unknown>) => {
    const blocker = await prisma.run.create({ data: { agentId: s.scope.agentId, threadId, status: 'running' } })
    await fire()
    const pending = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: { threadId } })
    assert.ok(pending.triggerDeliveryId && pending.triggerId)
    const waiting = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: pending.triggerDeliveryId } })
    await observeStage('recovery-before', { threadId, triggerId: pending.triggerId, deliveryId: waiting.id,
      admittedRevision: waiting.launchRevision, blockerRunId: blocker.id, expectedState: 'pending',
      deliveryStatus: waiting.status, pending })
    await prisma.run.update({ where: { id: blocker.id }, data: { status: 'completed' } })
    assert.equal(await sweepPendingThreadMessages(prisma), 1)
    return prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: waiting.id } })
  }
  if (entry === '16.06') {
    return fireWhileBusy(() => s.fireIngress(api, threadId, 'webhook', 'private', occurrenceKey))
  }
  if (entry === '05.01' || entry === '06.01' || entry === '07.01') {
    return s.fireIngress(api, threadId, entry === '05.01' ? 'scheduled' : entry === '06.01' ? 'webhook' : 'event',
      'private', occurrenceKey)
  }
  const type = entry === '05.02' ? 'interval' : entry === '05.04' ? 'webhook' : 'scheduled'
  const { trigger } = await s.createTrigger(threadId, type, 'private', entry === '05.03')
  if (entry === '03.01') {
    const response = await api.manual(trigger.id, occurrenceKey)
    const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: trigger.id } })
    assert.equal(JSON.parse(response.body).data.delivery.id, delivery.id)
    return delivery
  }
  if (entry === '05.04') {
    const idempotencyKey = await api.webhook(trigger.id, occurrenceKey)
    s.ingressKeys.push(idempotencyKey)
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey } })
    const payload = TriggerWebhookDispatchJobPayloadSchema.parse(job.payload)
    await assert.rejects(dispatchWebhookTrigger(failFirstDispatchTransaction(prisma), payload, admission),
      /transient dispatch failure/)
    const failed = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: trigger.id } })
    assert.equal(failed.status, 'failed')
    await observeStage('retry-before', { threadId, triggerId: trigger.id, deliveryId: failed.id,
      admittedRevision: failed.launchRevision, queueJobId: job.id, expectedState: 'failed', failed })
    await prisma.agentTriggerDelivery.update({ where: { id: failed.id }, data: { nextRetryAt: new Date(0) } })
    await retryFailedTriggerDeliveries(prisma, (db, input) => reattemptTriggerDelivery(db, input, admission))
    return prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failed.id } })
  }
  assert.ok(['05.02', '05.03', '05.06'].includes(entry))
  const tick = { now: s.occurrence, limit: 1, humanAuthorityAdmission: admission }
  if (entry === '05.06') {
    return fireWhileBusy(() => sweepDueScheduledTriggers(prisma, tick))
  }
  await sweepDueScheduledTriggers(prisma, tick)
  return prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: trigger.id } })
}
