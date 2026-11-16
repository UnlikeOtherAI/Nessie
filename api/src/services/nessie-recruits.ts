import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { KnowledgeProvider } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import type { NessieRecruitDeps } from '@nessie/team-admin'

import { getDeepWaterAgentAccess } from './deepwater-agent-access.js'

/**
 * What hiring a Nessie recruit needs from the API, built once for the route
 * and the MCP tool alike: the file and knowledge providers every new agent's
 * instruction documents cross, and the research service's own access read for
 * the setup list's research row.
 */
export const createNessieRecruitDeps = (input: {
  fileService: FileService
  knowledge: KnowledgeProvider
  prisma: PrismaClient
}): NessieRecruitDeps => ({
  files: input.fileService,
  knowledge: input.knowledge,
  research: async (actor, agentId) => {
    const access = await getDeepWaterAgentAccess(input.prisma, {
      organizationId: actor.tenant.organizationId,
      teamId: selectedTeamIdOf(actor.tenant),
      userId: actor.actor.actorId,
    })
    const agent = access.sharedAgents.find((target) => target.agentId === agentId)
    return { available: access.configured, done: agent?.enabled === true }
  },
})
