import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { KnowledgeProvider } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import type { NessieRecruitDeps } from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'
import { canConfigureTeamCrm } from './deepcrm-readiness.js'
import { getDeepWaterAgentAccess } from './deepwater-agent-access.js'

/**
 * What hiring a Nessie recruit needs from the API: the file and knowledge
 * providers every new agent's instruction documents cross, the research
 * service's own access read for the research row, the team's CRM choice for
 * the client-records rows, and the Clients authority deps the channel's page
 * reads a role with. Where a hire's model levels are read from depends on who
 * is hiring, so the route adds `models` per request.
 */
export const createNessieRecruitDeps = (input: {
  fileService: FileService
  humanAuthority: RouteDeps['humanAuthority']
  knowledge: KnowledgeProvider
  prisma: PrismaClient
  uoaAssuranceResolver: RouteDeps['uoaAssuranceResolver']
  avatarGeneration?: NessieRecruitDeps['avatarGeneration']
}): Omit<NessieRecruitDeps, 'models'> => ({
  avatarGeneration: input.avatarGeneration,
  clientRecords: async (actor) => {
    const organizationId = actor.tenant.organizationId
    const teamId = selectedTeamIdOf(actor.tenant)
    const [authority, team] = await Promise.all([
      input.prisma.commsCrmAuthority.findUnique({
        select: { provider: true }, where: { organizationId_teamId: { organizationId, teamId } },
      }),
      input.prisma.team.findFirst({
        select: { externalTeamId: true }, where: { id: teamId, project: { organizationId } },
      }),
    ])
    return {
      canConnect: team ? canConfigureTeamCrm(actor, team.externalTeamId) : false,
      connected: authority !== null,
    }
  },
  commsAuthority: { assuranceResolver: input.uoaAssuranceResolver, humanAuthority: input.humanAuthority },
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
