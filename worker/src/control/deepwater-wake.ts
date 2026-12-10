import { createHash } from 'node:crypto'

import type { Prisma } from '@prisma/client'
import { claimThreadRunOrPend } from '@nessie/db'
import {
  insertMessageBasis,
  insertMessageDisclosureSources,
  type DeepWaterBriefRun,
  type PreparedSavedActorAuthority,
} from '@nessie/runtime'
import {
  DEEP_WATER_DELIVERY_PURPOSE,
  DeepWaterDeliveryMessageMetadataSchema,
  triggerVisibilityRevision,
  type DeepWaterDeliveryKind,
} from '@nessie/schemas'

import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import { deepWaterSourceIdentity } from './deepwater-source-authority.js'
import { deepWaterWakeDeliveryPayload, deepWaterWakePlacement, deepWaterWakeTriggerKey } from './deepwater-wake-admission.js'
import { deepWaterReplyRoot } from './deepwater-messages.js'

/**
 * Waking the agent that asked for a research (Water plan amendments N4): one
 * hidden kickoff and one run per wake, never batched with other work, under
 * the identity of the person the agent asked for. Written inside the caller's
 * transaction, which already holds the product run's row lock.
 *
 * The kickoff id is deterministic per run, kind and turn, so a replayed job
 * reaches the same kickoff and the per-thread claim answers `duplicate`.
 */

type Tx = Prisma.TransactionClient

/** Formatted as the channel-policy kickoff id (`orchestrate-kickoff.ts`). */
export const deepWaterWakeKickoffId = (
  runId: string,
  kind: DeepWaterDeliveryKind,
  turnId: string | null,
): string => {
  const slot = kind === 'turn' ? turnId ?? '' : kind === 'start_unconfirmed' ? 'reap' : 'terminal'
  const hex = createHash('sha256').update(`nessie:deep-water:wake:${runId}:${kind}:${slot}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export type DeepWaterWakeOutcome =
  | { kind: 'claimed' | 'pended' | 'duplicate'; kickoffId: string }
  /** Nobody can be woken; the caller tells the person instead. */
  | { kind: 'unreachable'; reason: string }

const unreachable = (reason: string): DeepWaterWakeOutcome => ({ kind: 'unreachable', reason })

/**
 * Wake `agentId` in the run's origin thread with `content`. The kickoff sits
 * under the research card (F5), carries the run's full source basis and
 * private-conversation lineage (C2), and runs as the requester with their
 * captured identity.
 */
export const wakeDeepWaterAgent = async (
  tx: Tx,
  run: DeepWaterBriefRun,
  input: { agentId: string; kind: DeepWaterDeliveryKind; turnId: string | null; content: string },
  authority?: PreparedSavedActorAuthority,
): Promise<DeepWaterWakeOutcome> => {
  if (!run.threadId || !run.channelId || !run.requestedByUserId || !authority) {
    return unreachable('missing research wake source')
  }
  const placement = await deepWaterWakePlacement(tx, run, input.agentId, authority)
  if (!placement) return unreachable('research source or recipient no longer reachable')

  const kickoffId = deepWaterWakeKickoffId(run.id, input.kind, input.turnId)
  const managedSourceKey = deepWaterWakeTriggerKey(run.id, input.agentId)
  const trigger = await tx.agentTrigger.upsert({
    where: { managedSourceKey },
    create: { managedSourceKey, agentId: input.agentId, targetChannelId: run.channelId,
      targetThreadId: run.threadId, type: 'event', name: 'DeepWater research update' },
    update: {},
    select: { id: true, agentId: true, targetChannelId: true, targetThreadId: true, type: true,
      enabled: true, status: true, config: true, launchRevision: true, retiredAt: true },
  })
  if (trigger.type !== 'event' || trigger.agentId !== input.agentId
    || trigger.targetChannelId !== run.channelId || trigger.targetThreadId !== run.threadId
    || !trigger.enabled || trigger.status !== 'active' || trigger.retiredAt) {
    return unreachable('research wake trigger no longer active')
  }
  const deliveryWhere = { triggerId_dedupeKey: { triggerId: trigger.id, dedupeKey: kickoffId } }
  const delivered = await tx.agentTriggerDelivery.createMany({
    data: { triggerId: trigger.id, dedupeKey: kickoffId, source: DEEP_WATER_DELIVERY_PURPOSE, status: 'delivered',
      deliveredAt: new Date(), launchRevision: trigger.launchRevision,
      visibilityRevision: triggerVisibilityRevision(trigger.config),
      payload: deepWaterWakeDeliveryPayload(run, kickoffId, input.kind, input.turnId) },
    skipDuplicates: true,
  })
  if (!delivered.count) return { kind: 'duplicate', kickoffId }
  const delivery = await tx.agentTriggerDelivery.findUniqueOrThrow({ where: deliveryWhere, select: { id: true } })
  const lineage = { triggerId: trigger.id, triggerDeliveryId: delivery.id }
  const root = await deepWaterReplyRoot(tx, run)
  const metadata = DeepWaterDeliveryMessageMetadataSchema.parse({
    deepWaterDelivery: { schemaVersion: 1, runId: run.id, kind: input.kind, turnId: input.turnId },
  })
  await tx.message.upsert({
    where: { id: kickoffId },
    update: {},
    create: {
      id: kickoffId,
      agentId: input.agentId,
      content: input.content,
      metadata: metadata as Prisma.InputJsonValue,
      role: 'system',
      threadId: run.threadId,
      ...(root ? { rootMessageId: root } : {}),
    },
    select: { id: true },
  })
  // The full, unsubtracted basis: the kickoff is never shown to people, and
  // the woken run admits it as its trigger's lineage.
  await insertMessageBasis(tx, { messageId: kickoffId, organizationId: run.organizationId, basis: run.sourceScopes })
  await insertMessageDisclosureSources(tx, {
    messageId: kickoffId,
    organizationId: run.organizationId,
    sources: run.disclosureSources,
  })

  const actorContext = buildAgentActorContext({
    agentId: input.agentId,
    channelId: run.channelId,
    effectiveUserId: run.requestedByUserId,
    organizationId: run.organizationId,
    projectId: placement.projectId,
    source: DEEP_WATER_DELIVERY_PURPOSE,
    teamId: run.teamId,
    threadId: run.threadId,
    uoaIdentity: deepWaterSourceIdentity(run),
    authorizerOrigin: authority.actorContext?.actionContext.authorizerOrigin,
  })
  const principalUserId = run.principalUserId ?? undefined
  const claim = await claimThreadRunOrPend(tx, {
    agentId: input.agentId,
    ...(principalUserId ? { principalUserId } : {}),
    threadId: run.threadId,
    pending: { ...lineage, actorContext, channelId: run.channelId, interactive: false, messageId: kickoffId,
      ...(run.originRunId ? { launchParentRunId: run.originRunId } : {}) },
  })
  if (claim === 'claimed') {
    await startAgentRun(tx, {
      ...lineage,
      actorContext,
      agentId: input.agentId,
      channelId: run.channelId,
      messageId: kickoffId,
      organizationId: run.organizationId,
      ...(principalUserId ? { principalUserId } : {}),
      purpose: input.content,
      ...(run.originRunId ? { launchParentRunId: run.originRunId } : {}),
      threadId: run.threadId,
    })
  }
  return { kind: claim, kickoffId }
}
