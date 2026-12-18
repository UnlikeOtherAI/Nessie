import { isUntrustedInput } from '@nessie/schemas'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { type PrismaClient } from '@prisma/client'
import { INTERNAL_EVENT_DELIVERY_SOURCE, readSentryWebhookSettings, triggerVisibilityRevision,
  type AgentTriggerType } from '@nessie/schemas'
import { arrivalWatchClaim } from './arrival-watch-gate.js'
import { reattemptDocumentTriggerDelivery } from './document-trigger-dispatch.js'
import { reattemptTicketWorkDelivery } from './ticket-work-retry.js'
import { isSettledScheduledOccurrence } from './scheduled-occurrence.js'
import { prepareOpenEventPublisher } from './open-event-publisher.js'
import { queueTriggerRun } from './trigger-run.js'
import { dispatchWebhookTrigger } from './trigger-webhook.js'
import { queueWorkflowTriggerRun } from './workflow-trigger-run.js'

// sp-webhook: re-attempt a previously-failed trigger delivery. Loads the trigger
// fresh and routes to the agent or workflow queue path, reusing the existing
// delivery row so backoff state accumulates on the same record. The signature
// matches the `RetryReattempt` contract consumed by
// `retryFailedTriggerDeliveries` in `trigger-delivery-retry.ts`.
export const reattemptTriggerDelivery = async (
  prisma: PrismaClient,
  input: {
    dedupeKey?: string
    payload: unknown
    reuseDeliveryId: string
    retryLeaseUntil?: Date
    retryCount: number
    visibilityRevision?: string | null
    source: string
    triggerId: string
    type: AgentTriggerType
  },
  humanAuthorityAdmission?: HumanAuthorityAdmission,
): Promise<void> => {
  const lease = { id: input.reuseDeliveryId, triggerId: input.triggerId, status: 'failed' as const,
    nextRetryAt: input.retryLeaseUntil, visibilityRevision: input.visibilityRevision }
  // The source retries internal events. A manual fire requires the original requester.
  if (input.source === INTERNAL_EVENT_DELIVERY_SOURCE || input.source === 'manual') {
    await prisma.agentTriggerDelivery.updateMany({ where: lease, data: { nextRetryAt: null } })
    return
  }
  const delivery = await prisma.agentTriggerDelivery.findFirst({
    where: lease,
    select: { launchRevision: true, visibilityRevision: true, source: true, eventPublisher: true },
  })
  if (!delivery) return
  const ownedDelivery = {
    ...lease, launchRevision: delivery.launchRevision, visibilityRevision: delivery.visibilityRevision,
  }
  const trigger = await prisma.agentTrigger.findUnique({
    where: { id: input.triggerId },
    include: {
      agent: {
        select: {
          id: true,
          agentKind: true,
          organizationId: true,
          projectId: true,
          teamId: true,
        },
      },
      workflowInstallation: {
        select: {
          active: true,
          channelId: true,
          id: true,
          organizationId: true,
          projectId: true,
          status: true,
          teamId: true,
        },
      },
    },
  })

  if (trigger && (isUntrustedInput(trigger.config)
    || (triggerVisibilityRevision(trigger.config) ?? null) !== delivery.visibilityRevision)) {
    await prisma.agentTriggerDelivery.updateMany({
      where: ownedDelivery,
      data: { status: 'skipped', nextRetryAt: null, errorMessage: 'trigger_authority_changed' },
    })
    return
  }

  // A terminal scheduled occurrence has no next run and can be paused while
  // its already-persisted delivery is retrying. That delivery predates the
  // pause, so it remains owed. Other disabled/error/paused triggers stop
  // retries as before, including an operator pause that retains nextRunAt.
  if (
    !trigger
    || trigger.launchRevision !== delivery.launchRevision
    || !trigger.enabled
    || (trigger.status !== 'active' && !isSettledScheduledOccurrence(trigger, input))
  ) {
    await prisma.agentTriggerDelivery.updateMany({
      where: ownedDelivery,
      data: { nextRetryAt: null },
    })
    return
  }

  // A ticket trigger works in one thread per ticket, not a fixed one: its
  // dispatcher decides the stored event again.
  if (trigger.type === 'ticket_changed') {
    await reattemptTicketWorkDelivery(prisma, {
      organizationId: trigger.agent?.organizationId ?? null,
      payload: input.payload,
      retryCount: input.retryCount,
      reuseDeliveryId: input.reuseDeliveryId,
      retryLeaseUntil: input.retryLeaseUntil,
      triggerId: trigger.id,
    }, humanAuthorityAdmission)
    return
  }

  // A document trigger likewise: its dispatcher decides the page's change again.
  if (trigger.type === 'document_changed') {
    await reattemptDocumentTriggerDelivery(prisma, {
      launchRevision: delivery.launchRevision,
      organizationId: trigger.agent?.organizationId ?? null,
      payload: input.payload,
      retryCount: input.retryCount,
      reuseDeliveryId: input.reuseDeliveryId,
      retryLeaseUntil: input.retryLeaseUntil,
      triggerId: trigger.id,
    }, { humanAuthorityAdmission })
    return
  }

  const retry = { retryCount: input.retryCount, reuseDeliveryId: input.reuseDeliveryId,
    retryLeaseUntil: input.retryLeaseUntil,
    settledSchedulerRetry: isSettledScheduledOccurrence(trigger, input) }

  if (trigger.type === 'webhook' && input.source === 'webhook' && readSentryWebhookSettings(trigger.config)) {
    const dedupeKey = input.dedupeKey?.replace(/^webhook:/, '')
    if (!dedupeKey) throw new Error('SENTRY_DELIVERY_KEY_REQUIRED')
    await dispatchWebhookTrigger(prisma, { triggerId: input.triggerId, dedupeKey,
      payload: input.payload, launchRevision: delivery.launchRevision,
      visibilityRevision: delivery.visibilityRevision ?? undefined },
      humanAuthorityAdmission, retry)
    return
  }

  const publisher = delivery.source?.startsWith('event:')
    ? await prepareOpenEventPublisher(delivery.eventPublisher, humanAuthorityAdmission) : undefined
  if (trigger.workflowInstallationId && trigger.workflowInstallation) {
    await queueWorkflowTriggerRun(prisma, {
      publisher, dedupeKey: input.dedupeKey,
      payload: input.payload,
      retry,
      source: input.source,
      trigger: {
        id: trigger.id,
        launchRevision: trigger.launchRevision,
        type: trigger.type,
        workflowInstallation: trigger.workflowInstallation,
      },
    })
    return
  }

  if (!trigger.agent || !trigger.targetChannelId || !trigger.targetThreadId) {
    await prisma.agentTriggerDelivery.updateMany({
      where: ownedDelivery,
      data: { nextRetryAt: null },
    })
    return
  }

  // A one-shot watch may have been answered since this delivery failed.
  const claim = arrivalWatchClaim(trigger)
  await queueTriggerRun(prisma, {
    publisher, humanAuthorityAdmission,
    ...(claim ? { canCommit: claim } : {}),
    ...(
      input.source === 'scheduler'
      && (trigger.type === 'scheduled' || trigger.type === 'interval')
        ? { admissionPolicy: 'scheduled_fail_closed' as const }
        : {}
    ),
    dedupeKey: input.dedupeKey,
    payload: input.payload,
    retry,
    source: input.source,
    trigger: {
      agent: {
        agentKind: trigger.agent.agentKind,
        organizationId: trigger.agent.organizationId,
        projectId: trigger.agent.projectId,
        teamId: trigger.agent.teamId,
      },
      agentId: trigger.agent.id,
      config: trigger.config,
      id: trigger.id,
      // Unused by a retry, which continues in its delivery's thread; read so the fire has one shape.
      reportThreadId: trigger.reportThreadId,
      targetChannelId: trigger.targetChannelId,
      targetThreadId: trigger.targetThreadId,
      launchRevision: trigger.launchRevision,
      type: trigger.type,
    },
  })
}
