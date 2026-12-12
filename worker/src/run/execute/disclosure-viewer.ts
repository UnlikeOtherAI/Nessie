import type { PrismaClient } from '@prisma/client'
import {
  resolveDisclosureViewer as resolveRuntimeDisclosureViewer,
  type LiveEntitlements,
  type DisclosureViewer,
} from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { RunContext } from './types.js'
import { consumePresencePeople, presenceSourceFor } from './shared-presence-authority.js'

/**
 * Who a run reads as, for the disclosure predicate.
 *
 * A run's *reach* (what it may recall) and its *viewer* (what it may re-read
 * from the transcript) are the same question asked of the same person, so this
 * resolves from the same `effectiveUserId` the memory path already uses.
 *
 * Scheduled and trigger-fired runs are not anonymous: they carry the immutable
 * `createdByUserId` of whoever set them up, and that identity is revalidated
 * against live org/team membership when the trigger fires, arriving here as
 * `effectiveUserId`. So a schedule reads as its owner. Only genuine
 * automation with no originating user — a system job with no owner — resolves
 * to `autonomous`, which sees unrestricted content only.
 *
 * Entitlements are always resolved live from the user id. The stored
 * project/team tuple on a trigger is last-seen metadata, not authority.
 */
export const resolveDisclosureViewer = async (
  prisma: PrismaClient,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>,
  organizationId: string,
  /** The run's team (`RunContext.channel.owningTeamId`); reach is taken inside it. */
  teamId: string | null,
  liveEntitlements?: LiveEntitlements,
): Promise<DisclosureViewer> => {
  const effectiveUserId =
    payload.actorContext.actionContext.effectiveUserId
    ?? (payload.actorContext.actor.actorType === 'user'
      ? payload.actorContext.actor.actorId
      : undefined)

  if (payload.actorContext.actor.actorType === 'user' && effectiveUserId !== payload.actorContext.actor.actorId) {
    const source = presenceSourceFor(payload.actorContext)
    if (!source || source.placement.organizationId !== organizationId
      || (teamId && source.placement.teamId !== teamId)) return { kind: 'denied' }
    await consumePresencePeople(prisma, source)
    const room = source.placement
    const requiredScopes = [{ scopeType: 'organization', scopeId: organizationId },
      { scopeType: 'team', scopeId: room.teamId }, { scopeType: 'channel', scopeId: room.channelId }]
    const [owner, requester] = await Promise.all([source.owner, source.requester].map(actor =>
      resolveRuntimeDisclosureViewer(prisma, organizationId, actor.actor.actorId, {
        sourceActor: actor, teamId: room.teamId, requiredScopes,
      })))
    if (owner?.kind !== 'user' || requester?.kind !== 'user') return { kind: 'denied' }
    const scopes = requiredScopes.filter(scope => [owner, requester].every(viewer =>
      viewer.scopes.some(entry => entry.scopeType === scope.scopeType && entry.scopeId === scope.scopeId)))
    return { kind: 'user', userId: owner.userId, teamId: room.teamId, scopes }
  }
  return resolveRuntimeDisclosureViewer(prisma, organizationId, effectiveUserId, {
    agentId: effectiveUserId ? undefined : (
      payload.actorContext.actor.actorType === 'agent'
        ? payload.actorContext.actor.actorId
        : payload.actorContext.actionContext.agentId
    ),
    uoaIdentity: payload.actorContext.actionContext.uoaIdentity, sourceActor: payload.actorContext,
    liveEntitlements,
    teamId,
  })
}

/** Open direct requested reads only after setup has admitted every inherited source. */
export const openRunRequestedReads = (
  context: RunContext,
  payload: RunExecuteJobPayload,
  viewer: DisclosureViewer,
  liveRequester: boolean,
): void => {
  if (
    liveRequester
    && viewer.kind === 'user'
    && viewer.userId === payload.actorContext.actor.actorId
    && !context.run.delegationInvocationId
  ) {
    context.consumedSources.openRequestedReads({
      messageId: payload.messageId,
      scopeKeys: new Set(viewer.scopes.map((scope) => `${scope.scopeType}:${scope.scopeId}`)),
      userId: viewer.userId,
    })
  }
}
