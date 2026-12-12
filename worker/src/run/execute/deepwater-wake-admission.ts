import { isDeepStrictEqual } from 'node:util'
import type { PrismaClient } from '@prisma/client'
import { runTriggerContributorsAreCurrent } from '@nessie/db'
import { lockDeepWaterBriefRun, prepareSavedActorAuthority, readDeepWaterBriefRun,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { DEEP_WATER_DELIVERY_PURPOSE, DeepWaterDeliveryMessageMetadataSchema, triggerVisibilityRevision,
  type RunExecuteJobPayload } from '@nessie/schemas'

import { deepWaterSourceIdentity } from '../../control/deepwater-source-authority.js'
import { deepWaterWakeKickoffId } from '../../control/deepwater-wake.js'
import { deepWaterWakeDeliveryPayload, deepWaterWakePlacement,
  deepWaterWakeTriggerKey } from '../../control/deepwater-wake-admission.js'
import { HumanAuthorityDeferredError } from '../human-authority.js'

/** Recheck the research and exact occurrence before any prompt reaches a provider. */
export const revalidateDeepWaterWakeAdmission = async (
  prisma: PrismaClient,
  input: { runId: string; organizationId: string; agentId: string; channelId: string; threadId: string },
  payload: Pick<RunExecuteJobPayload, 'actorContext' | 'messageId' | 'batchMessageIds' | 'promptOverride'>,
  humanAuthorityAdmission?: HumanAuthorityAdmission,
): Promise<'admitted' | 'cancelled' | 'unrelated'> => {
  const { runId, organizationId, threadId, agentId, channelId } = input
  const actor = payload.actorContext
  const current = await prisma.run.findUnique({ where: { id: runId }, select: {
    launchParentRunId: true, principalUserId: true,
    triggerMessage: { select: { id: true, metadata: true, deletedAt: true, role: true, agentId: true } },
    triggerDelivery: { select: { source: true, status: true, dedupeKey: true, launchRevision: true,
      visibilityRevision: true, payload: true, trigger: { select: { id: true, agentId: true, targetChannelId: true,
        targetThreadId: true, managedSourceKey: true, type: true, config: true, retiredAt: true,
        enabled: true, status: true, launchRevision: true } } } },
  } })
  const message = current?.triggerMessage
  const parsed = DeepWaterDeliveryMessageMetadataSchema.safeParse(message?.metadata)
  const delivery = current?.triggerDelivery
  const wakePurpose = actor.actionContext.purpose === DEEP_WATER_DELIVERY_PURPOSE
  if (!wakePurpose && !parsed.success && delivery?.source !== DEEP_WATER_DELIVERY_PURPOSE) return 'unrelated'
  if (!current || !wakePurpose || !parsed.success || !message || message.deletedAt || message.role !== 'system'
    || message.agentId !== agentId || payload.messageId !== message.id
    || (payload.batchMessageIds !== undefined && !isDeepStrictEqual(payload.batchMessageIds, [message.id]))
    || payload.promptOverride !== undefined || !delivery || delivery.source !== DEEP_WATER_DELIVERY_PURPOSE
    || delivery.status !== 'delivered' || delivery.dedupeKey !== message.id
    || actor.actor.actorType !== 'agent' || actor.actor.actorId !== agentId
    || actor.tenant.organizationId !== organizationId) return 'cancelled'
  const { runId: briefId, kind, turnId } = parsed.data.deepWaterDelivery
  if (deepWaterWakeKickoffId(briefId, kind, turnId) !== message.id) return 'cancelled'
  const trigger = delivery.trigger
  if (trigger.managedSourceKey !== deepWaterWakeTriggerKey(briefId, agentId) || trigger.type !== 'event'
    || trigger.agentId !== agentId || trigger.targetChannelId !== channelId || trigger.targetThreadId !== threadId
    || !trigger.enabled || trigger.status !== 'active' || trigger.retiredAt
    || delivery.launchRevision !== trigger.launchRevision
    || (delivery.visibilityRevision ?? undefined) !== triggerVisibilityRevision(trigger.config)) return 'cancelled'

  const locator = { organizationId, runId: briefId }
  const run = await readDeepWaterBriefRun(prisma, locator)
  if (!run?.requestedByUserId || run.deliveryBlockedReason || run.channelId !== channelId || run.threadId !== threadId
    || run.originRunId !== current.launchParentRunId || run.principalUserId !== current.principalUserId
    || actor.tenant.teamId !== run.teamId || actor.actionContext.effectiveUserId !== run.requestedByUserId
    || !isDeepStrictEqual(actor.actionContext.uoaIdentity, deepWaterSourceIdentity(run))
    || !isDeepStrictEqual(delivery.payload, deepWaterWakeDeliveryPayload(run, message.id, kind, turnId))) {
    return 'cancelled'
  }
  const authority = await prepareSavedActorAuthority(prisma, { organizationId, teamId: run.teamId,
    userId: run.requestedByUserId, origin: run.authorityActorContext,
  }, humanAuthorityAdmission, undefined, { fresh: true })
  if (authority.decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
  const authorizer = authority.actorContext?.actionContext.authorizerOrigin
  if (!isDeepStrictEqual(actor.actionContext.authorizerOrigin, authorizer)) {
    return 'cancelled'
  }
  return prisma.$transaction(async tx => {
    const locked = await lockDeepWaterBriefRun(tx, locator)
    if (!locked || locked.run.deliveryBlockedReason || locked.run.status === 'cancelled'
      || !await runTriggerContributorsAreCurrent(tx, runId, payload)) return 'cancelled'
    return await deepWaterWakePlacement(tx, locked.run, agentId, authority) ? 'admitted' : 'cancelled'
  })
}
