import type { Prisma, PrismaClient } from '@prisma/client'
import { parseAgentId, parseOrganizationId, parseTeamId, type WsScope } from '@nessie/schemas'

/**
 * The realtime audience of one team's content that has no channel of its own
 * — an agent, a team's accounts or tools (docs/standards/team-model.md). A
 * connection holds only its own session's team scope, so another team never
 * hears it. A row with no team (a built-in agent every team shares) reaches
 * the organisation scope, whose events carry ids only and say "refetch".
 */
export const teamOrOrganizationScope = (input: {
  organizationId: string
  teamId: string | null | undefined
}): WsScope => input.teamId
  ? { kind: 'team', organizationId: parseOrganizationId(input.organizationId), teamId: parseTeamId(input.teamId) }
  : { kind: 'organization', organizationId: parseOrganizationId(input.organizationId) }

/**
 * Where an `agent.updated` for one agent goes: its team (or the organisation
 * for a built-in agent with none) and the agent's own scope.
 */
export const agentRealtimeScopes = async (
  prisma: Pick<PrismaClient, 'agent'> | Prisma.TransactionClient,
  input: { agentId: string; organizationId: string },
): Promise<WsScope[]> => {
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId },
    select: { teamId: true },
  })
  return [
    teamOrOrganizationScope({ organizationId: input.organizationId, teamId: agent?.teamId }),
    { kind: 'agent', agentId: parseAgentId(input.agentId) },
  ]
}
