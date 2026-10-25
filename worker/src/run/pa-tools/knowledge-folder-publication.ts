import { subtractImpliedScopes } from '@nessie/runtime'
import type { KnowledgeSpaceRecord, loadKnowledgeFolderAudience } from '@nessie/knowledge'
import { isAdminRole } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import { assertProjectWriteDestination } from './ticket-context.js'
import { readPublicationTeamAudience } from './publication-audience.js'

type FolderAudience = Awaited<ReturnType<typeof loadKnowledgeFolderAudience>>

const provedProjectReaders = async (
  context: BuiltinToolRuntimeContext, space: KnowledgeSpaceRecord, audience: FolderAudience,
): Promise<string[] | undefined> => {
  if (space.ownerAgentId || space.visibility !== 'project' || !audience.complete
    || audience.hasShares || space.memberAgentIds.length > 0) return undefined
  const team = await readPublicationTeamAudience(context, space.organizationId, resolveRunTeamId(context))
  const projectMembers = new Set(audience.projectMemberIds)
  const readers = new Set(team.filter(member => audience.projectVisibility === 'public'
    || isAdminRole(member.role) || projectMembers.has(member.userId)).map(member => member.userId))
  return [space.createdBy, ...space.memberUserIds].every(id => readers.has(id)) ? [...readers] : undefined
}

/** Folder names are immediately visible metadata: they have no protected version body. */
export const assertFolderNamePublication = async (
  context: BuiltinToolRuntimeContext, space: KnowledgeSpaceRecord, audience: FolderAudience,
): Promise<void> => {
  const refuse = () => new Error('This research contains private sources that cannot be put in a folder name here. '
    + 'Use an appropriate private document, or start from sources this Documents audience can read.')
  if (!context.consumedSources) throw new Error('Folder names require the run’s current document source provenance.')
  if (context.consumedSources.privateConversationSources().length) throw refuse()
  const projectReaders = await provedProjectReaders(context, space, audience)
  if (projectReaders) {
    await assertProjectWriteDestination(context, { organizationId: space.organizationId,
      projectId: space.projectId, taskUserIds: projectReaders })
    return
  }
  const teamId = resolveRunTeamId(context)
  // Explicit members can widen a private/channel home beyond its nominal
  // scope, so those sources are not implicitly releasable as versionless names.
  const implied = [{ scopeType: 'organization', scopeId: space.organizationId },
    { scopeType: 'team', scopeId: teamId }]
  const remaining = subtractImpliedScopes(context.consumedSources.list(), implied)
  // A team-visible shared agent's instructions are already readable to every
  // possible reader of a Documents space inside that same selected team.
  for (const scope of remaining) {
    if (scope.scopeType !== 'agent' || !await context.prisma.agent.count({ where: {
      id: scope.scopeId, organizationId: space.organizationId, teamId, visibility: 'team',
      agentKind: 'shared', deletedAt: null, systemManaged: false,
    } })) throw refuse()
  }
}
