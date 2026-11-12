import type { Prisma, PrismaClient } from '@prisma/client'
import { parseSystemHomeKey, privateAgentHomeKey, type AuthorizedActionContext } from '@nessie/schemas'
import { hasBrowserTeamMembership, type BrowserTeamMembershipDatabase } from './team-membership.js'

/**
 * The only home surfaces that can carry a person's temporary browser state.
 *
 * A non-null AgentBinding principal is a Personal Assistant presence, not a
 * private-home marker. Home bindings are deliberately principal-null and the
 * channel's canonical key, sole membership, and binding prove the audience.
 */
export type PrivateBrowserHomeDatabase = Pick<
  PrismaClient,
  'agent' | 'agentBinding' | 'channelMember' | 'thread'
> & BrowserTeamMembershipDatabase

export type PrivateBrowserHome = {
  agentId: string
  organizationId: string
  threadId: string
  userId: string
  teamId?: string
  sourceActor?: AuthorizedActionContext
}

/**
 * Identifies the canonical one-person home without granting access. Shared
 * DMs, PA presences, and team channels are not personal browser homes.
 */
export const privateBrowserHomeTeam = async (
  prisma: PrivateBrowserHomeDatabase | Prisma.TransactionClient,
  input: PrivateBrowserHome,
): Promise<string | null> => {
  const [thread, identity] = await Promise.all([
    prisma.thread.findFirst({
      where: { id: input.threadId, channel: { organizationId: input.organizationId } },
      select: {
        channel: {
          select: {
            dmKey: true,
            id: true,
            project: { select: { teamId: true } },
            systemChannelType: true,
            type: true,
            visibility: true,
            _count: { select: { members: true } },
          },
        },
      },
    }),
    prisma.agent.findFirst({
      where: { id: input.agentId, organizationId: input.organizationId },
      select: { agentKind: true, ownerUserId: true, systemManaged: true, systemSlug: true, visibility: true },
    }),
  ])
  if (!thread || thread.channel.type !== 'dm' || !thread.channel.project?.teamId
    || thread.channel.visibility !== 'private' || thread.channel._count.members !== 1) return null

  const [member, binding] = await Promise.all([
    prisma.channelMember.count({ where: { channelId: thread.channel.id, userId: input.userId } }),
    prisma.agentBinding.count({
      where: { agentId: input.agentId, channelId: thread.channel.id, principalUserId: null },
    }),
  ])
  if (member !== 1 || binding !== 1) return null

  if (!identity) return null
  const channel = thread.channel
  const teamId = thread.channel.project.teamId
  if (identity.visibility === 'private' && identity.ownerUserId === input.userId) {
    return channel.systemChannelType === null && channel.dmKey === privateAgentHomeKey({
      agentId: input.agentId, organizationId: input.organizationId, ownerUserId: input.userId,
    }) ? teamId : null
  }
  // A system home is this person's in the team its channel root is in.
  const home = parseSystemHomeKey(channel.dmKey)
  if (!home || home.organizationId !== input.organizationId || home.userId !== input.userId
    || home.teamId !== teamId) return null
  if (identity.agentKind === 'personal_assistant') {
    return channel.systemChannelType === 'personal_assistant' && home.kind === 'personal_assistant' ? teamId : null
  }
  return identity.systemManaged && identity.systemSlug !== null
    && channel.systemChannelType === 'system_agent'
    && home.kind === 'global_agent' && home.slug === identity.systemSlug ? teamId : null
}

/** Canonical audience structure never substitutes for current exact-team authority. */
export const isPrivateBrowserHome = async (
  prisma: PrivateBrowserHomeDatabase | Prisma.TransactionClient,
  input: PrivateBrowserHome,
): Promise<boolean> => {
  const teamId = await privateBrowserHomeTeam(prisma, input)
  return teamId !== null && (!input.teamId || input.teamId === teamId)
    && hasBrowserTeamMembership(prisma, { ...input, teamId })
}
