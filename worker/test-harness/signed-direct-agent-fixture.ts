import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import { privateTriggerOwnerOf } from '@nessie/db'
import { RunExecuteJobPayloadSchema, TRIGGER_WEBHOOK_DISPATCH_TOPIC,
  TriggerWebhookDispatchJobPayloadSchema } from '@nessie/schemas'
import { createAgentRecord, createAgentTrigger } from '@nessie/team-admin'

import { triggerWebhookEvidenceApi } from '../../api/test/fixtures/trigger-webhook-evidence.js'
import { dispatchWebhookTrigger } from '../src/control/trigger-webhook.js'
import type { setupTriggerResources } from '../test/db/trigger-resource-fixture.js'

/** Sign through the registered public receiver for an owner-only direct-agent destination. */
export async function createSignedDirectAgentFixture(
  t: TestContext, resources: Awaited<ReturnType<typeof setupTriggerResources>>,
) {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const { prisma, scope: source, owner, ingressKeys, admission } = resources
  const agent = await createAgentRecord(prisma, {
    name: `Signed direct-agent fixture ${randomUUID()}`,
    role: 'assistant',
    organizationId: source.organizationId,
    ownerUserId: source.userId,
    projectId: source.projectId,
    teamId: source.teamId,
    visibility: 'private',
  })
  assert.ok(agent.homeChannelId)
  const scope = { ...source, agentId: agent.id, channelId: agent.homeChannelId }
  const app = triggerWebhookEvidenceApi(t)
  await app.ready()
  return {
    scope,
    async prepare(threadId?: string, occurrenceKey: string = randomUUID()) {
      const target = threadId
        ? await prisma.thread.findFirstOrThrow({ where: { id: threadId, channelId: scope.channelId } })
        : await prisma.thread.create({ data: { channelId: scope.channelId } })
      const secret = randomUUID()
      const created = await createAgentTrigger(prisma, scope.agentId, {
        type: 'webhook', visibility: 'private', webhookSigningSecret: secret,
        targetChannelId: scope.channelId, targetThreadId: target.id,
      }, { actorContext: owner, launchOrigin: { organizationId: scope.organizationId,
        projectId: scope.projectId, teamId: scope.teamId, userId: scope.userId } })
      assert.ok(created)
      const trigger = await prisma.agentTrigger.findUniqueOrThrow({
        where: { id: created.id },
        select: { id: true, launchRevision: true, config: true, agentId: true, type: true, workflowInstallationId: true },
      })
      assert.equal(trigger.agentId, scope.agentId)
      assert.equal(trigger.workflowInstallationId, null)
      assert.equal(privateTriggerOwnerOf(trigger), scope.userId)
      const triggerId = trigger.id
      const idempotencyKey = `trigger-webhook:${triggerId}:${occurrenceKey}`
      ingressKeys.push(idempotencyKey)
      return {
        triggerId, threadId: target.id, channelId: scope.channelId, agentId: scope.agentId,
        dedupeKey: occurrenceKey, launchRevision: trigger.launchRevision,
        async deliver() {
          const body = JSON.stringify({ occurrence: occurrenceKey })
          const signature = createHmac('sha256', secret).update(body).digest('hex')
          const response = await app.inject({ method: 'POST', url: `/api/triggers/${triggerId}/webhook`,
            payload: body, headers: { 'content-type': 'application/json', 'x-nessie-delivery-id': occurrenceKey,
              'x-nessie-signature': `sha256=${signature}` } })
          assert.equal(response.statusCode, 202, response.body)
          assert.deepEqual(response.json().data, { accepted: true, dedupeKey: occurrenceKey, existing: false, triggerId })
          const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey } })
          assert.equal(job.topic, TRIGGER_WEBHOOK_DISPATCH_TOPIC)
          const accepted = TriggerWebhookDispatchJobPayloadSchema.parse(job.payload)
          assert.equal(accepted.triggerId, triggerId)
          assert.equal(accepted.dedupeKey, occurrenceKey)
          assert.equal(accepted.launchRevision, trigger.launchRevision)
          assert.ok(accepted.eventPosition)
          await dispatchWebhookTrigger(prisma, accepted, admission)
          const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
            where: { triggerId_dedupeKey: { triggerId, dedupeKey: `webhook:${occurrenceKey}` } },
          })
          assert.equal(delivery.status, 'delivered')
          assert.equal(delivery.source, 'webhook')
          assert.equal(delivery.launchRevision, trigger.launchRevision)
          const run = await prisma.run.findFirstOrThrow({
            where: { triggerId, triggerDeliveryId: delivery.id, agentId: scope.agentId, threadId: target.id },
          })
          const execution = await prisma.queueJob.findFirstOrThrow({
            where: { topic: 'run.execute', payload: { path: ['runId'], equals: run.id } },
          })
          const payload = RunExecuteJobPayloadSchema.parse(execution.payload)
          assert.equal(payload.actorContext.actor.actorType, 'agent')
          assert.equal(payload.actorContext.actor.actorId, scope.agentId)
          assert.equal(payload.actorContext.actionContext.effectiveUserId, scope.userId)
          assert.equal(payload.actorContext.tenant.teamId, scope.teamId)
          assert.equal(payload.actorContext.actionContext.purpose, 'webhook')
          return {
            triggerId, ingressJobId: job.id, dedupeKey: occurrenceKey, httpStatus: response.statusCode,
            deliveryId: delivery.id, runId: run.id, executionJobId: execution.id, payload,
            principal: { publisher: { authenticatedAs: 'webhook-hmac' as const, humanId: null },
              configuredBy: scope.userId, effectiveUserId: scope.userId, actorId: scope.agentId },
          }
        },
      }
    },
  }
}
