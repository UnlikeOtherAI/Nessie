import type { PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { resolveAgentSkillPolicy } from '@nessie/knowledge'
import { isAdminActor, projectKickoffSendKey, type AuthorizedActionContext, type ProjectKickoff } from '@nessie/schemas'
import {
  buildAccessibleChannelWhere, PROJECT_KICKOFF_SKILL_SLUG, projectLeadAgentSelect, projectLeadRank, projectOwesKickoff,
} from '@nessie/team-admin'

/**
 * Who can run a new project's interview for this person, and where
 * (docs/standards/project-kickoff.md). Null whenever pressing the button could
 * not work, so Overview never shows one that would refuse.
 */
export const readProjectKickoff = async (
  prisma: PrismaClient,
  input: {
    actorContext: AuthorizedActionContext
    organizationId: string
    projectId: string
    teamId: string | null | undefined
  },
): Promise<ProjectKickoff | null> => {
  const { actorContext, organizationId, projectId, teamId } = input
  if (actorContext.actor.actorType !== 'user' || !teamId
    || !await projectOwesKickoff(prisma, { organizationId, projectId, teamId })) return null
  const userId = actorContext.actor.actorId
  const skill = await prisma.platformSkill.findFirst({
    where: { slug: PROJECT_KICKOFF_SKILL_SLUG, publishedReleaseId: { not: null } }, select: { id: true },
  })
  if (!skill) return null

  const [agents, channels] = await Promise.all([
    prisma.agent.findMany({
      where: { AND: [
        buildVisibleAgentWhere({ organizationId, teamId, userId }),
        { agentKind: 'shared', visibility: 'team', parentAgentId: null, systemManaged: false, deletedAt: null },
      ] },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, ...projectLeadAgentSelect },
    }),
    // The project's own public rooms: what is written from one is the project's, not one person's.
    prisma.channel.findMany({
      where: {
        ...buildAccessibleChannelWhere({ organizationId, teamId, userId }),
        adminOnlyPosting: false, archivedAt: null, projectId, systemChannelType: null, type: 'standard', visibility: 'public',
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 50,
      select: {
        id: true,
        agentBindings: { where: { principalUserId: null }, select: { agentId: true } },
        members: { where: { userId }, select: { userId: true } },
      },
    }),
  ])
  if (channels.length === 0) return null

  const ranked = agents.flatMap((agent) => {
    const rank = projectLeadRank(agent)
    return rank === null ? [] : [{ agent, rank }]
  }).sort((left, right) => left.rank - right.rank)
  for (const { agent } of ranked) {
    const bound = channels.find((channel) => channel.agentBindings.some((binding) => binding.agentId === agent.id))
    // Placing an agent in a room is an owner's or admin's (`bindAgentToChannelAsPerson`).
    const channel = bound ?? (isAdminActor(actorContext) ? channels[0] : undefined)
    if (!channel) continue
    const policy = await resolveAgentSkillPolicy(prisma, agent.id)
    if (!policy.effective.some((row) => row.skillId === skill.id && row.available && row.releaseId && row.loadMode !== 'excluded')) {
      continue
    }
    const started = await prisma.agentConversationStartReceipt.findFirst({
      where: {
        agentId: agent.id, teamId, userId, threadId: { not: null }, messageId: { not: null },
        clientMessageId: { startsWith: projectKickoffSendKey(projectId) },
      },
      orderBy: { createdAt: 'desc' }, select: { channelId: true, threadId: true },
    })
    return {
      agentId: agent.id,
      agentName: agent.name,
      channelId: channel.id,
      needsBinding: !bound,
      needsJoin: channel.members.length === 0,
      started: started?.threadId ? { channelId: started.channelId, threadId: started.threadId } : null,
    }
  }
  return null
}
