import { projectOwningTeamId, teamOrOrganizationScope } from '@nessie/db'
import { parseOrganizationId, parseTeamId, parseUserId } from '@nessie/schemas'
import type { RouteDeps } from '../routes/types.js'

type Trigger = { type: string; agentId?: string | undefined; scopeProjectId?: string | undefined }

/** Publish after the lifecycle write commits. Rule and agent details are read through REST. */
export const publishTicketTriggerChange = async (
  deps: Pick<RouteDeps, 'prisma' | 'realtimeHub'>,
  organizationId: string,
  { type, agentId, scopeProjectId }: Trigger,
): Promise<void> => {
  if (type !== 'ticket_changed' || !agentId || !scopeProjectId || !deps.realtimeHub) return
  const [agent, teamId] = await Promise.all([
    deps.prisma.agent.findFirst({
      where: { id: agentId, organizationId },
      select: { visibility: true, ownerUserId: true },
    }),
    projectOwningTeamId(deps.prisma, scopeProjectId),
  ])
  if (!agent || !teamId) return
  const team = teamOrOrganizationScope({ organizationId, teamId })
  if (agent.visibility === 'private' && !agent.ownerUserId) return
  const scope = agent.visibility === 'private' && agent.ownerUserId
    ? {
        kind: 'user' as const, organizationId: parseOrganizationId(organizationId),
        teamId: parseTeamId(teamId), userId: parseUserId(agent.ownerUserId),
      }
    : team
  await deps.realtimeHub.publishWs([scope], {
    event: 'board.updated',
    data: { projectId: scopeProjectId, ticketRulesChanged: true },
  })
}
