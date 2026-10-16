import type { PrismaClient } from '@prisma/client'
import { buildAgentEntitlementWhere, agentDirectorySelect, type AgentEntitlementScope } from './agent-list.js'
import { mapAgentDirectoryRecord } from './agent-record.js'

/** One entitled superset; ordinary/system views are structural client projections. */
export const listAgentDirectory = async (prisma: PrismaClient, scope: AgentEntitlementScope) => {
  const agents = await prisma.agent.findMany({
    where: buildAgentEntitlementWhere({ ...scope, includeSystemManaged: true }),
    select: agentDirectorySelect(scope), orderBy: { createdAt: 'asc' },
  })
  return agents.map(mapAgentDirectoryRecord)
}
