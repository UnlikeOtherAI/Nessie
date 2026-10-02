import type { Prisma, PrismaClient } from '@prisma/client'
import {
  SOCIAL_COMMENT_REPLY_PURPOSE,
  SOCIAL_PAGE_COMMENT_EVENT,
  SocialCommentModeSchema,
  type AuthorizedActionContext,
  type SocialCommentMode,
} from '@nessie/schemas'
import { hasSocialCommentReach, type SocialCommentReach } from '@nessie/team-admin'

import { effectiveUserIdOfActor } from './pa-tools/access.js'

/*
 * Which channels' public comments a run reaches
 * (docs/plans/2026-09-28-comms/event-triggers.md §8): a comment's wake reaches
 * the channel it woke on, and knows its post; any other run reaches the
 * channels the person it acts for manages; a run with neither reaches none.
 * Read from the run's actor context and the delivery the fire stamped on it,
 * never from anything the model says.
 */

type ActorLike = Pick<AuthorizedActionContext, 'actionContext' | 'actor'>

/** A comment's wake: its trigger, its channel and post, and the trigger's mode and installer as they are now. */
export type SocialCommentWake = {
  triggerId: string
  endpointId: string
  postId: string
  mode: SocialCommentMode
  installedByUserId: string | null
  /** The trigger is still switched on and healthy. */
  live: boolean
}

type Reader = Pick<Prisma.TransactionClient, 'agentTriggerDelivery'>

const configRecord = (config: unknown): Record<string, unknown> =>
  config && typeof config === 'object' && !Array.isArray(config) ? config as Record<string, unknown> : {}

/** The wake a run is, when a comment woke it and its delivery is this agent's; null for every other run. */
export const socialCommentWakeOf = async (
  client: Reader,
  input: { actorContext: ActorLike; agentId: string },
): Promise<SocialCommentWake | null> => {
  const { actionContext } = input.actorContext
  if (actionContext.purpose !== SOCIAL_COMMENT_REPLY_PURPOSE || !actionContext.internalEventDeliveryId) return null
  const delivery = await client.agentTriggerDelivery.findUnique({
    where: { id: actionContext.internalEventDeliveryId },
    select: {
      subjectKey: true,
      trigger: { select: {
        id: true, agentId: true, eventName: true, scopeKind: true, scopeRef: true, config: true,
        enabled: true, status: true,
      } },
    },
  })
  const trigger = delivery?.trigger
  if (!delivery?.subjectKey || !trigger?.scopeRef || trigger.agentId !== input.agentId
    || trigger.eventName !== SOCIAL_PAGE_COMMENT_EVENT.name || trigger.scopeKind !== 'comms_endpoint') {
    return null
  }
  const config = configRecord(trigger.config)
  const mode = SocialCommentModeSchema.safeParse(config['mode'])
  const installed = config['installedByUserId']
  return {
    triggerId: trigger.id,
    endpointId: trigger.scopeRef,
    postId: delivery.subjectKey,
    mode: mode.success ? mode.data : 'suggest',
    installedByUserId: typeof installed === 'string' ? installed : null,
    live: trigger.enabled && trigger.status === 'active',
  }
}

/**
 * What the run reaches, and the wake it is when it is one. A comment's wake
 * that lost its delivery reaches nothing: it is never a person's request.
 */
export const socialCommentReachOf = async (
  client: Reader,
  input: { actorContext: ActorLike; agentId: string },
): Promise<{ reach: SocialCommentReach | null; wake: SocialCommentWake | null }> => {
  const wake = await socialCommentWakeOf(client, input)
  if (wake) return { reach: { kind: 'wake', endpointId: wake.endpointId }, wake }
  if (input.actorContext.actionContext.purpose === SOCIAL_COMMENT_REPLY_PURPOSE) return { reach: null, wake: null }
  const userId = effectiveUserIdOfActor(input.actorContext)
  return {
    reach: userId ? {
      kind: 'person', userId,
      ...(input.actorContext.actionContext.uoaIdentity
        ? { uoaIdentity: input.actorContext.actionContext.uoaIdentity } : {}),
    } : null,
    wake: null,
  }
}

/** Whether the run is offered the comment tools at all: one read of its reach. */
export const runHasSocialReach = async (
  prisma: PrismaClient,
  input: { actorContext: ActorLike; agentId: string; organizationId: string },
): Promise<boolean> => {
  const { reach } = await socialCommentReachOf(prisma, input)
  return hasSocialCommentReach(prisma, { organizationId: input.organizationId, reach })
}
