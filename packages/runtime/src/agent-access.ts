import { isAdminActor, isAdminRole } from '@nessie/schemas'
import type { ChannelSystemType, Prisma, PrismaClient } from '@prisma/client'
import {
  agentInSelectedTeamWhere, buildAgentVisibilityWhere, buildVisibleAgentWhere, channelInTeamWhere,
  conversableSiteAgentFilter,
} from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority } from './actor-human-authority.js'
import { matchesCapturedHumanAuthority } from './captured-human-authority.js'
import { resolveLiveEntitlementDecision, type LiveEntitlements,
  type ResolveLiveEntitlementsDeps } from './uoa-live-entitlements.js'

export type ChannelAccessRow = {
  systemChannelType: ChannelSystemType | null
  type: string
  visibility: string
}

/**
 * Membership, not visibility: binding an agent to a channel requires the caller
 * to be IN that channel, so a public channel they never joined is not enough.
 * A soft-deleted channel is never returned, members of it included, and
 * neither is a channel outside the selected `teamId`.
 */
export const getChannelIfMember = async (
  prisma: PrismaClient,
  userId: string,
  organizationId: string,
  channelId: string,
  teamId: string,
): Promise<ChannelAccessRow | null> => {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId, AND: [channelInTeamWhere(teamId)] },
    select: {
      deletedAt: true,
      dashboardId: true,
      systemChannelType: true,
      type: true,
      organizationId: true,
      visibility: true,
      members: { where: { userId }, select: { id: true }, take: 1 },
    },
  })
  if (
    !channel
    || channel.deletedAt
    || channel.dashboardId
    || channel.organizationId !== organizationId
    || channel.members.length === 0
  ) {
    return null
  }
  return {
    systemChannelType: channel.systemChannelType,
    type: channel.type,
    visibility: channel.visibility,
  }
}

export const isAgentVisibleToUser = async (
  // Widened to the transaction client so a caller inside `$transaction` asks
  // the same question with the same answer; the read itself is unchanged.
  prisma: PrismaClient | Prisma.TransactionClient,
  input: {
    agentId: string
    organizationId: string
    /** The selected team; an agent of another team is never visible. */
    teamId: string | null
    uoaMembershipVerified?: boolean
    userId: string
  },
): Promise<boolean> =>
  (await prisma.agent.count({
    where: {
      AND: [buildVisibleAgentWhere({
        organizationId: input.organizationId,
        teamId: input.teamId,
        uoaMembershipVerified: input.uoaMembershipVerified ?? false,
        userId: input.userId,
      })],
      id: input.agentId,
    },
  })) > 0

/**
 * UOA could not answer whether this person still holds access. Neither a yes
 * nor a no: the API answers 503 (`UOA_AUTHORIZATION_UNAVAILABLE`) and a
 * worker tool call fails and may be retried.
 */
export class AgentAccessUnavailableError extends Error {
  constructor() {
    super('UOA_AUTHORIZATION_UNAVAILABLE')
    this.name = 'AgentAccessUnavailableError'
  }
}

/**
 * Live entitlements for an agent read: an authoritative refusal is `denied`,
 * and a UOA that could not answer throws `AgentAccessUnavailableError`. A
 * caller that carries the request's admitted actor as `sourceActor` is
 * answered from that original authority, once its fields name that actor.
 */
export const resolveAgentReadEntitlements = async (
  prisma: Parameters<typeof resolveLiveEntitlementDecision>[0],
  input: Parameters<typeof resolveLiveEntitlementDecision>[1] & {
    sourceActor?: AuthorizedActionContext; teamId?: string
  },
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<LiveEntitlements> => {
  const actor = input.sourceActor
  if (actor?.actionContext.uoaIdentity) {
    if (!matchesCapturedHumanAuthority({ actor: { actorType: 'user', actorId: input.userId },
      tenant: { organizationId: input.organizationId, teamId: input.teamId ?? actor.tenant.teamId },
      actionContext: { requestId: 'agent-read', uoaIdentity: input.uoaIdentity ?? actor.actionContext.uoaIdentity },
    }, actor)) return { kind: 'denied' }
    return resolveOriginalActorEntitlements(prisma as PrismaClient, actor)
  }
  const decision = await resolveLiveEntitlementDecision(prisma, input, deps)
  if (decision.status === 'unavailable') throw new AgentAccessUnavailableError()
  return decision.status === 'allowed' ? decision.entitlements : { kind: 'denied' }
}

/**
 * The request actor's own live entitlements, consumed from its original
 * admitted authority. A UOA read rebuilt from the session's identity fields
 * loses the app's private assurance resolver and always reads as an outage, so
 * every surface deciding for the person asking takes its answer from here.
 */
export const resolveOriginalActorEntitlements = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<LiveEntitlements> => {
  if (actorContext.actionContext.uoaIdentity) {
    const decision = await consumeActorHumanAuthority(prisma, actorContext)
    if (decision.status === 'unavailable' || decision.status === 'expired') throw new AgentAccessUnavailableError()
    return decision.status === 'allowed' ? decision.entitlements : { kind: 'denied' }
  }
  return resolveAgentReadEntitlements(prisma, {
    organizationId: actorContext.tenant.organizationId,
    userId: actorContext.actor.actorId,
  })
}

/**
 * The one agent reachability predicate shared by edit authority and surfaces.
 * The selected team (`tenant.teamId`) is checked first, for an organisation
 * owner or admin too: their reach is every agent of that team, never another.
 *
 * UOA reads consume the request's original admitted authority. Rebuilding a
 * read from identity fields loses its private resolver. Missing or expired
 * custody and a UOA outage throw `AgentAccessUnavailableError` rather than answering
 * false. Answering false turned every per-agent read into "agent not found"
 * while the agent list (which needs no live UOA read) still listed the agent,
 * and the client's read cache treats a 404 as a revocation and blanks the
 * whole agent list with it.
 */
/** The canonical reachability predicate, also evaluated in a prepared page's entity statement. */
export const agentAccessibleToActorWhere = (
  actorContext: AuthorizedActionContext, entitlements: LiveEntitlements,
): Prisma.AgentWhereInput | null => {
  const teamId = actorContext.tenant.teamId ?? null
  if (!teamId || entitlements.kind === 'denied'
    || entitlements.organizationId !== actorContext.tenant.organizationId
    || entitlements.userId !== actorContext.actor.actorId) return null
  const isOrganizationAdmin = entitlements.kind === 'uoa'
    ? isAdminRole(entitlements.organizationRole) : isAdminActor(actorContext)
  if (isOrganizationAdmin) return {
    AND: [agentInSelectedTeamWhere(teamId), buildAgentVisibilityWhere({
      organizationId: actorContext.tenant.organizationId, userId: actorContext.actor.actorId,
      uoaMembershipVerified: entitlements.kind === 'uoa',
    })], organizationId: actorContext.tenant.organizationId, systemManaged: false,
    deletedAt: null, siteAgentInstallation: conversableSiteAgentFilter(),
  }
  return buildVisibleAgentWhere({ organizationId: actorContext.tenant.organizationId, teamId,
    uoaMembershipVerified: entitlements.kind === 'uoa', userId: actorContext.actor.actorId })
}

export const isAgentAccessibleToActor = async (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, agentId: string,
  verifiedEntitlements?: LiveEntitlements,
): Promise<boolean> => {
  if (!actorContext.tenant.teamId) return false
  const where = agentAccessibleToActorWhere(actorContext,
    verifiedEntitlements ?? await resolveOriginalActorEntitlements(prisma, actorContext))
  return where !== null && await prisma.agent.count({ where: { AND: [where], id: agentId } }) > 0
}
