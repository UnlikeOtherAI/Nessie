import type { Prisma, PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere, channelInTeamWhere, projectInTeamWhere, NO_SELECTED_TEAM_ID } from '@nessie/db'
import { UserStatusServiceError } from './user-status-errors.js'

export type StatusOwner = {
  organizationId: string
  /** The selected team: a rule names only an agent of that team. */
  teamId?: string | null
  userId: string
}
export const validateRuleTargets = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  owner: StatusOwner,
  input: {
    agentId: string | null
    channelId: string | null
    projectId: string | null
    scope: 'fallback' | 'channel' | 'project'
  },
): Promise<void> => {
  if (input.scope === 'channel' && !input.channelId) {
    throw new UserStatusServiceError(400, 'CHANNEL_REQUIRED', 'Channel rule requires a channel')
  }
  if (input.scope === 'project' && !input.projectId) {
    throw new UserStatusServiceError(400, 'PROJECT_REQUIRED', 'Project rule requires a project')
  }
  const [channel, project, agent] = await Promise.all([
    input.channelId
      ? prisma.channel.findFirst({
          where: { id: input.channelId, organizationId: owner.organizationId, deletedAt: null,
            ...channelInTeamWhere(owner.teamId ?? NO_SELECTED_TEAM_ID) },
          select: { id: true },
        })
      : null,
    input.projectId
      ? prisma.project.findFirst({
          where: { id: input.projectId, organizationId: owner.organizationId, deletedAt: null,
            ...projectInTeamWhere(owner.teamId ?? NO_SELECTED_TEAM_ID) },
          select: { id: true },
        })
      : null,
    input.agentId
      ? prisma.agent.findFirst({
          where: {
            id: input.agentId,
            AND: [buildVisibleAgentWhere({ ...owner, teamId: owner.teamId ?? null })],
          },
          select: { id: true },
        })
      : null,
  ])
  if (input.channelId && !channel) {
    throw new UserStatusServiceError(404, 'CHANNEL_NOT_FOUND', 'Channel not found')
  }
  if (input.projectId && !project) {
    throw new UserStatusServiceError(404, 'PROJECT_NOT_FOUND', 'Project not found')
  }
  if (input.agentId && !agent) {
    throw new UserStatusServiceError(404, 'AGENT_NOT_FOUND', 'Agent not found')
  }
}

