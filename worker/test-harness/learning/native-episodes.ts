import { ensureKnowledgeFolder, ensureAgentDocsSpace, type SpaceViewer } from '@nessie/knowledge'

import { nativeTraining } from './confirmation.js'
import type { HarnessContext } from './context.js'
import type { LearningEpisode } from './fixtures/index.js'
import type { ArmOrganization } from './seed.js'

/** Public training environment only. No held-out title or expected content is available here. */
export const prepareNativeEpisode = async (context: HarnessContext, org: ArmOrganization,
  episode: LearningEpisode, variantSeed?: number): Promise<LearningEpisode> => {
  const training = nativeTraining(variantSeed)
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
  const { page: dossiers } = await ensureKnowledgeFolder(context.prisma, { ...base, title: training.folderPath[0]! })
  const { page: year } = await ensureKnowledgeFolder(context.prisma, { ...base, title: training.folderPath[1]!, parentPageId: dossiers.id })
  return { ...episode, calls: [{ tool: 'kb_list', arguments: {} },
    // IDs are common-world setup. The real tools demonstrate idempotent reuse,
    // so extraction can ground every operation the reference procedure names.
    { tool: 'kb_folder_create', arguments: { spaceId, title: training.folderPath[0]! } },
    { tool: 'kb_folder_create', arguments: { spaceId, parentPageId: dossiers.id, title: training.folderPath[1]! } },
    { tool: 'kb_document_compose', arguments: { spaceId, parentPageId: year.id, title: `${training.client} — dossier`,
      markdown: training.headings.map((heading, index) => `## ${heading}\n\n${index === 0 ? training.client : 'Not provided.'}`).join('\n\n') } }] }
}
