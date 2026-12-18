import { projectInTeamWhere } from '@nessie/db'
import type { DisclosureViewer } from '@nessie/runtime'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/** Instruction sources already readable to the approved project's current team audience. */
export const reviewedProjectInstructionAgents = async (
  context: Pick<BuiltinToolRuntimeContext, 'runContext' | 'prisma'>, disclosureViewer: DisclosureViewer,
): Promise<ReadonlySet<string>> => {
  const scope = context.runContext?.emailTriggerReply?.scope
  if (!scope?.projectId || disclosureViewer.kind !== 'user'
    || disclosureViewer.teamId !== scope.launchOrigin.teamId) return new Set()
  const project = await context.prisma.project.findFirst({ where: {
    id: scope.projectId, organizationId: scope.launchOrigin.organizationId,
    AND: [projectInTeamWhere(scope.launchOrigin.teamId, scope.launchOrigin.userId)], deletedAt: null,
  }, select: { id: true } })
  if (!project) return new Set()
  const held = disclosureViewer.scopes.filter(source => source.scopeType === 'agent').map(source => source.scopeId)
  if (!held.length) return new Set()
  const agents = await context.prisma.agent.findMany({ where: {
    id: { in: held }, organizationId: scope.launchOrigin.organizationId,
    teamId: scope.launchOrigin.teamId, agentKind: 'shared', visibility: 'team', deletedAt: null,
    bindings: { some: { channel: { projectId: scope.projectId, visibility: 'public', type: 'standard',
      deletedAt: null, archivedAt: null, systemChannelType: null } } },
  }, select: { id: true } })
  return new Set(agents.map(agent => agent.id))
}
