import type { Prisma, PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from './agent-visibility.js'

/**
 * The teams and channels a person belongs to, which is who a `team` or
 * `channel` space opens to ("Everyone on your team", "Everyone in a channel you
 * pick"). A space's `teamId` / `channelId` are bare columns with no relation to
 * filter through, so both forms of the rule take these ids: the synchronous
 * `canReadSpace` through the loaded viewer, and every query through
 * `visibleKnowledgeSpaceWhere`. Read from the same local membership rows as the
 * project arm's `ProjectMember`, so a list and a single read give one answer.
 */
export type KnowledgeSpaceReach = {
  channelIds: readonly string[]
  teamIds: readonly string[]
}

export const loadKnowledgeSpaceReach = async (
  prisma: Pick<PrismaClient, 'channelMember' | 'teamMember'>,
  input: { organizationId: string; userId: string },
): Promise<KnowledgeSpaceReach> => {
  const [teams, channels] = await Promise.all([
    prisma.teamMember.findMany({
      where: { userId: input.userId, team: { project: { organizationId: input.organizationId } } },
      select: { teamId: true },
    }),
    prisma.channelMember.findMany({
      where: { userId: input.userId, channel: { organizationId: input.organizationId, deletedAt: null } },
      select: { channelId: true },
    }),
  ])
  return {
    channelIds: channels.map((row) => row.channelId),
    teamIds: teams.map((row) => row.teamId),
  }
}

export type VisibleKnowledgeSpaceWhereInput = {
  organizationId: string
  /** The person's team and channel memberships (`loadKnowledgeSpaceReach`). */
  reach: KnowledgeSpaceReach
  /** UOA has freshly proved the user's org membership for this request. */
  uoaMembershipVerified?: boolean
  userId: string
}

/**
 * The Prisma form of a human's knowledge-space read access. Query callers use
 * this for relation filters, while @nessie/knowledge keeps the synchronous
 * `canReadSpace` form for already-loaded records. Agent-owned spaces derive
 * their human audience from the same live agent-visibility predicate used by
 * agent lists and detail reads; their stored visibility never widens access.
 */
export const visibleKnowledgeSpaceWhere = (
  input: VisibleKnowledgeSpaceWhereInput,
): Prisma.KnowledgeSpaceWhereInput => ({
  deletedAt: null,
  organizationId: input.organizationId,
  OR: [
    {
      ownerAgentId: { not: null },
      OR: [
        { members: { some: { userId: input.userId } } },
        { ownerAgent: { is: buildVisibleAgentWhere(input) } },
      ],
    },
    {
      ownerAgentId: null,
      OR: [
        { createdBy: input.userId },
        { members: { some: { userId: input.userId } } },
        { visibility: 'organization' },
        {
          visibility: 'project',
          project: { members: { some: { userId: input.userId } } },
        },
        ...(input.reach.teamIds.length > 0
          ? [{ visibility: 'team' as const, teamId: { in: [...input.reach.teamIds] } }]
          : []),
        ...(input.reach.channelIds.length > 0
          ? [{ visibility: 'channel' as const, channelId: { in: [...input.reach.channelIds] } }]
          : []),
      ],
    },
  ],
})
