import { isAdminActor, isAdminRole } from '@nessie/schemas'
import type { ChannelSystemType, Prisma, PrismaClient } from '@prisma/client'
import { buildAgentVisibilityWhere, buildVisibleAgentWhere, channelInTeamWhere } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { resolveLiveEntitlements, type LiveEntitlements } from './uoa-live-entitlements.js'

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
    where: { id: channelId, project: channelInTeamWhere(teamId).project },
    select: {
      deletedAt: true,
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
  userId: string,
  organizationId: string,
  agentId: string,
  uoaMembershipVerified = false,
): Promise<boolean> =>
  (await prisma.agent.count({
    where: {
      AND: [buildVisibleAgentWhere({ organizationId, userId, uoaMembershipVerified })],
      id: agentId,
    },
  })) > 0

/** The one agent reachability predicate shared by edit authority and surfaces. */
export const isAgentAccessibleToActor = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  agentId: string,
  verifiedEntitlements?: LiveEntitlements,
): Promise<boolean> => {
  const entitlements = verifiedEntitlements ?? await resolveLiveEntitlements(prisma, {
    organizationId: actorContext.tenant.organizationId,
    uoaIdentity: actorContext.actionContext.uoaIdentity,
    userId: actorContext.actor.actorId,
  })
  if (
    entitlements.kind === 'denied'
    || entitlements.organizationId !== actorContext.tenant.organizationId
    || entitlements.userId !== actorContext.actor.actorId
  ) return false
  const isOrganizationAdmin = entitlements.kind === 'uoa'
    ? isAdminRole(entitlements.organizationRole)
    : isAdminActor(actorContext)
  if (isOrganizationAdmin) {
    return (await prisma.agent.count({
      where: {
        AND: [buildAgentVisibilityWhere({
          organizationId: actorContext.tenant.organizationId,
          userId: actorContext.actor.actorId,
          uoaMembershipVerified: entitlements.kind === 'uoa',
        })],
        id: agentId,
        organizationId: actorContext.tenant.organizationId,
        systemManaged: false,
      },
    })) > 0
  }
  return isAgentVisibleToUser(
    prisma,
    actorContext.actor.actorId,
    actorContext.tenant.organizationId,
    agentId,
    entitlements.kind === 'uoa',
  )
}
