import type { Prisma, PrismaClient } from '@prisma/client'
import { agentInTeamWhere } from '@nessie/db'
import type { AgentRecord } from '@nessie/schemas'
import {
  agentEntitlementInclude,
  buildAgentEntitlementWhere,
  resolveAgentOwnerProfiles,
  mapAgentRecord,
  type AgentEntitlementScope,
} from '@nessie/team-admin'

/**
 * Which agents count as running on a model — the one definition the AI models
 * page's "In use" count and the list that count opens both read, so the number
 * and the agents behind it cannot disagree about who is included.
 *
 * - **Not deleted.** A soft-deleted agent answers neither "this strands three
 *   agents" nor "nobody uses it".
 * - **Not a subtask helper.** A helper an agent spawned copies its parent's
 *   model and ends with the task; it is not an agent anybody chose a model for,
 *   and the agents list does not show it.
 * - **In the selected team.** Another team's agents are no number of this
 *   team's, on the organisation's page as on a team's
 *   (docs/standards/team-model.md).
 */
export const countedAgentWhere = (input: {
  organizationId: string
  teamId: string
}): Prisma.AgentWhereInput => ({
  deletedAt: null,
  organizationId: input.organizationId,
  parentAgentId: null,
  ...agentInTeamWhere(input.teamId),
})

/**
 * The agents on one exact provider/model pair that the caller may see — the
 * list behind a disabled row's "Still used by N agents".
 *
 * Narrower than the count by construction, never wider: it is the caller's
 * ordinary agent entitlement (`buildAgentEntitlementWhere`, the Agents page's
 * own), so another person's private agent is counted and never listed.
 */
export const listEntitledAgentsOnModel = async (
  prisma: PrismaClient,
  scope: Omit<AgentEntitlementScope, 'includeSystemManaged'>,
  pair: { model: string; provider: string; teamId?: string },
): Promise<AgentRecord[]> => {
  // A team named in the query narrows inside the selected team, never past it.
  if (pair.teamId && pair.teamId !== scope.teamId) return []
  const entitlement: AgentEntitlementScope = { ...scope, includeSystemManaged: false }
  const agents = await prisma.agent.findMany({
    include: agentEntitlementInclude(entitlement),
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    where: {
      ...buildAgentEntitlementWhere(entitlement),
      ...countedAgentWhere({ organizationId: scope.organizationId, teamId: scope.teamId }),
      model: pair.model,
      provider: pair.provider,
    },
  })
  const owners = await resolveAgentOwnerProfiles(prisma, {
    organizationId: scope.organizationId,
    ownerUserIds: agents.flatMap((agent) => agent.ownerUserId ? [agent.ownerUserId] : []),
    teamId: scope.teamId,
    ...(scope.uoaIdentity ? { uoaIdentity: scope.uoaIdentity } : {}),
  })
  return agents.map((agent) => mapAgentRecord(
    agent, agent.ownerUserId
      ? owners.get(agent.ownerUserId) ?? { userId: agent.ownerUserId, ownerState: 'unknown' }
      : null,
  ))
}
