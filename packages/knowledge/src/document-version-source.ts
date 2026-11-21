import { scopeForVisibility, UNKNOWN_SOURCE_SCOPE_TYPE } from '@nessie/memory'
import type { TaskSetDisclosure, TaskSetSource } from '@nessie/schemas'
import { canReadSpace } from './access.js'
import { mapSpace, mapVersion, spaceInclude, versionInclude } from './native-mappers.js'
import { viewerHoldsPageShare } from './page-shares.js'
import { canReadKnowledgePageVersion } from './version-disclosure-access.js'
import { TaskSetSourceError } from './task-set-records.js'

import type { TaskSetKnowledgeAccess, TaskSetResolvedSource } from './task-set-access.js'

/** Exact-version content read: current home/share entitlement AND that retained version's basis. */
export const resolveKnowledgeFileVersionSource = async (
  access: TaskSetKnowledgeAccess, source: Pick<TaskSetSource, 'pageId' | 'versionId'>,
  options: { requireSpaceRead?: boolean } = {},
): Promise<TaskSetResolvedSource & { retainedBasisScopes: TaskSetDisclosure['basisScopes']; savedAt: string; native: boolean }> => {
  const { prisma, organizationId, viewer } = access
  const page = await prisma.knowledgePage.findFirst({
    where: { id: source.pageId, organizationId, deletedAt: null },
    select: {
      id: true, kind: true, status: true, deletedAt: true, sensitivityTier: true, privateToAgentId: true,
      projectId: true, space: { include: spaceInclude },
    },
  })
  if (!page || !['file', 'spreadsheet'].includes(page.kind) || page.space.deletedAt !== null) {
    throw new TaskSetSourceError('source_unavailable', 'The pinned source is unavailable.')
  }
  const space = mapSpace(page.space)
  const shared = !options.requireSpaceRead && await viewerHoldsPageShare(prisma, {
    organizationId, actorType: access.actorType, page: { ...page, deletedAt: null }, viewer, minimum: 'view',
  })
  if ((!canReadSpace(space, viewer) && !shared) || (access.actorType === 'agent' && (
    page.sensitivityTier === 'restricted'
      || (page.privateToAgentId !== null && page.privateToAgentId !== viewer.agent?.id)
  ))) throw new TaskSetSourceError('authorization_lost', 'The source document is not accessible.')
  const version = mapVersion(await prisma.knowledgePageVersion.findFirst({
    where: { id: source.versionId, pageId: source.pageId }, include: versionInclude,
  }))
  if (!version?.attachmentId) throw new TaskSetSourceError('source_unavailable', 'The pinned source version is unavailable.')
  if (!canReadKnowledgePageVersion(version, access.disclosureViewer)) {
    throw new TaskSetSourceError('authorization_lost', 'The pinned source version is not accessible.')
  }
  const home = space.ownerAgentId ? { scopeType: 'agent', scopeId: space.ownerAgentId }
    : scopeForVisibility({ ...space, visibility: space.visibility ?? 'project' })
  if (home.scopeType === UNKNOWN_SOURCE_SCOPE_TYPE) {
    throw new TaskSetSourceError('unclassified_input', 'The source home has no disclosure scope.')
  }
  return {
    attachmentId: version.attachmentId,
    retainedBasisScopes: version.basisScopes, savedAt: version.createdAt, native: page.kind === 'spreadsheet',
    disclosure: {
      classified: true,
      basisScopes: [home, ...version.basisScopes],
      disclosureSources: version.disclosureSources,
    },
  }
}
