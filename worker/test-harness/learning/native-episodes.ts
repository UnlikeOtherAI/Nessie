import { ensureKnowledgeFolder, ensureAgentDocsSpace, type SpaceViewer } from '@nessie/knowledge'

import type { HarnessContext } from './context.js'
import type { LearningEpisode } from './fixtures/index.js'
import type { ArmOrganization } from './seed.js'

/** Public training environment only. No held-out title or expected content is available here. */
export const prepareNativeEpisode = async (context: HarnessContext, org: ArmOrganization,
  episode: LearningEpisode): Promise<LearningEpisode> => {
  const scope = org.scope
  const agent = await context.prisma.agent.findUniqueOrThrow({ where: { id: scope.agentId }, select: { name: true } })
  const { spaceId } = await ensureAgentDocsSpace(context.prisma, { organizationId: scope.organizationId,
    projectId: scope.projectId, agentId: scope.agentId, agentName: agent.name })
  const viewer: SpaceViewer = { team: { teamId: scope.teamId,
    projectIds: new Set([scope.projectId]), agentIds: new Set([scope.agentId]) }, baseEntitled: true,
    bypass: false, organizationRole: 'owner', uoaMembershipVerified: false, userId: scope.userId,
    projectIds: new Set([scope.projectId]), visibleAgentIds: new Set([scope.agentId]) }
  const base = { organizationId: scope.organizationId, spaceId, createdBy: scope.userId, viewer,
    principal: { actorType: 'user' as const, actorId: scope.userId } }
  const { page: dossiers } = await ensureKnowledgeFolder(context.prisma, { ...base, title: 'Dossiers' })
  const { page: year } = await ensureKnowledgeFolder(context.prisma, { ...base, title: '2026', parentPageId: dossiers.id })
  return { ...episode, calls: [{ tool: 'kb_list', arguments: {} },
    { tool: 'kb_document_compose', arguments: { spaceId, parentPageId: year.id, title: 'Novak s.r.o. — dossier',
      markdown: '## Company\n\nNovak s.r.o.\n\n## Contacts\n\nNot provided.\n\n## Open questions\n\nAsk for the missing details.' } }] }
}
