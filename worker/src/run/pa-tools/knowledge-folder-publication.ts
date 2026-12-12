import { subtractImpliedScopes } from '@nessie/runtime'
import type { KnowledgeSpaceRecord, loadKnowledgeFolderAudience } from '@nessie/knowledge'
import { isAdminRole } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import { assertProjectWriteDestination } from './ticket-context.js'
import { readPublicationTeamAudience, publicationAudienceCanReadAgent } from './publication-audience.js'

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

/**
 * Folder names are immediately visible metadata: they have no protected
 * version body. A folder of a project space read by exactly the project's
 * readers is a project write, decided on requester authority like a ticket
 * (`assertProjectWriteDestination`). Any other home's explicit members can
 * widen it beyond its nominal scope, so there private conversation is refused
 * and only the team's own material and agents its readers see go in.
 */
export const assertFolderNamePublication = async (
  context: BuiltinToolRuntimeContext, space: KnowledgeSpaceRecord, audience: FolderAudience,
): Promise<void> => {
  const refuse = () => new Error('This research contains private sources that cannot be put in a folder name here. '
    + 'Use an appropriate private document, or start from sources this Documents audience can read.')
  if (!context.consumedSources) throw new Error('Folder names require the run’s current document source provenance.')
  const projectReaders = await provedProjectReaders(context, space, audience)
  if (projectReaders) {
    await assertProjectWriteDestination(context, { organizationId: space.organizationId,
      projectId: space.projectId, taskUserIds: projectReaders })
    return
  }
  if (context.consumedSources.privateConversationSources().length) throw refuse()
  const teamId = resolveRunTeamId(context)
  // Explicit members can widen a private/channel home beyond its nominal
  // scope, so those sources are not implicitly releasable as versionless names.
  const implied = [{ scopeType: 'organization', scopeId: space.organizationId },
    { scopeType: 'team', scopeId: teamId }]
  const remaining = subtractImpliedScopes(context.consumedSources.list(), implied)
  const readers = await readPublicationTeamAudience(context, space.organizationId, teamId)
  // Agent visibility includes channel reach and live stewardship, not merely
  // the stored visibility flag. Use the shared publication predicate.
  for (const scope of remaining) {
    if (scope.scopeType !== 'agent' || !await publicationAudienceCanReadAgent(context, {
      organizationId: space.organizationId, teamId, agentId: scope.scopeId, readers,
    })) throw refuse()
  }
}
