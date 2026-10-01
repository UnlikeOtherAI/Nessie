import type { Prisma, PrismaClient } from '@prisma/client'
import type { AgentRecord } from '@nessie/schemas'
import {
  agentEntitlementInclude,
  buildAgentEntitlementWhere,
  mapAgentRecord,
  withLiveAgentOwners,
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
 * - **In the organisation, and in the team when a team's catalogue asks.**
 */
export const countedAgentWhere = (input: {
  organizationId: string
  teamId?: string
}): Prisma.AgentWhereInput => ({
  deletedAt: null,
  organizationId: input.organizationId,
  parentAgentId: null,
  ...(input.teamId ? { teamId: input.teamId } : {}),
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
  const entitlement: AgentEntitlementScope = { ...scope, includeSystemManaged: false }
  const agents = await prisma.agent.findMany({
    include: await agentEntitlementInclude(entitlement),
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    where: {
      ...await buildAgentEntitlementWhere(entitlement),
      ...countedAgentWhere({
        organizationId: scope.organizationId,
        ...(pair.teamId ? { teamId: pair.teamId } : {}),
      }),
      model: pair.model,
      provider: pair.provider,
    },
  })
  return withLiveAgentOwners(agents.map(mapAgentRecord), scope.organizationId)
}
