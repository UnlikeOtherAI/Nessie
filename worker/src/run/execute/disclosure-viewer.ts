import type { PrismaClient } from '@prisma/client'
import {
  disclosureReaderActorOf, resolveRoomSharedMessages, viewerSatisfiesBasis, withDevSectionAccess,
  resolveDisclosureViewer as resolveRuntimeDisclosureViewer,
  type BasisScopeRow,
  type LiveEntitlements,
  type DisclosureViewer,
} from '@nessie/runtime'
import type { AuthorizedActionContext, RunExecuteJobPayload } from '@nessie/schemas'
import type { RunContext } from './types.js'
import { consumePresencePeople, presenceSourceFor } from './shared-presence-authority.js'
import { HumanAuthorityDeferredError } from '../human-authority.js'

export const onProofUnavailable = (): never => { throw new HumanAuthorityDeferredError('unavailable') }

/**
 * Who a run reads as, for the disclosure predicate.
 *
 * A run's *reach* (what it may recall) and its *viewer* (what it may re-read
 * from the transcript) are the same question asked of the same person, so this
 * resolves from the same `effectiveUserId` the memory path already uses.
 *
 * A private trigger reads as its revalidated owner. A team trigger reads
 * as its bound agent, even when a person pressed Run now.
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
  citedScopes?: readonly BasisScopeRow[],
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
        sourceActor: actor, teamId: room.teamId, requiredScopes, onProofUnavailable,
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
    requiredScopes: citedScopes, onProofUnavailable,
    liveEntitlements,
    teamId,
  })
}

/**
 * A transcript or checkpoint can cite scopes (mailboxes, connectors, public
 * projects) that aren't loaded until named. Resolve them for the same admitted
 * reader. A restricted presence viewer has no such actor and stays restricted.
 */
export const withRunSourceAccess = async (
  prisma: PrismaClient, viewer: DisclosureViewer, basis: readonly BasisScopeRow[],
): Promise<DisclosureViewer> => {
  if (viewer.kind !== 'user' || viewerSatisfiesBasis(basis, viewer)) return viewer
  const actor = disclosureReaderActorOf(viewer)
  if (!actor || !viewer.teamId) return withDevSectionAccess(prisma, viewer, basis)
  return resolveRuntimeDisclosureViewer(prisma, actor.tenant.organizationId, viewer.userId, {
    sourceActor: actor, teamId: viewer.teamId, requiredScopes: basis, onProofUnavailable,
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

/**
 * The window's turns shared into its room, and who shared each
 * (`resolveRoomSharedMessages`) — asked only for a viewer who reads the room:
 * a member of it, or anyone in the organisation for an open room (public, not
 * a DM, not a system conversation). An autonomous viewer reads no shared post.
 */
export const roomSharedTurns = async (
  prisma: PrismaClient,
  organizationId: string,
  viewer: DisclosureViewer,
  sourceActor: AuthorizedActionContext | undefined,
  turns: ReadonlyArray<{
    agentId: string | null
    basisScopes: ReadonlyArray<{ scopeId: string; scopeType: string }>
    disclosureSources: ReadonlyArray<{ sourceAuthorUserId: string | null; sourceChannelId: string }>
    id: string
    thread: { channel: { id: string; systemChannelType: string | null; type: string; visibility: string } }
  }>,
): Promise<Map<string, string>> => {
  const restricted = turns.filter((turn) => turn.basisScopes.length > 0)
  const channel = restricted[0]?.thread.channel
  if (!channel || (viewer.kind !== 'user' && viewer.kind !== 'agent')) return new Map()
  const openRoom = channel.visibility === 'public' && channel.type === 'standard' && !channel.systemChannelType
  const member = viewer.scopes.some((scope) => scope.scopeType === 'channel' && scope.scopeId === channel.id)
  if (!openRoom && !member) return new Map()
  return resolveRoomSharedMessages(prisma, {
    channelId: channel.id, sourceActor,
    messages: restricted.map((turn) => ({
      agentId: turn.agentId,
      basis: turn.basisScopes,
      disclosureSources: turn.disclosureSources,
      messageId: turn.id,
    })),
    organizationId,
  })
}
