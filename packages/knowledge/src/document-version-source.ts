import { scopeForVisibility, UNKNOWN_SOURCE_SCOPE_TYPE } from '@nessie/memory'
import type { TaskSetDisclosure, TaskSetSource } from '@nessie/schemas'
import { canReadSpace } from './access.js'
import { mapSpace, mapVersion, spaceInclude, versionInclude } from './native-mappers.js'
import { viewerHoldsPageShare } from './page-shares.js'
import { canReadKnowledgePageVersion } from './version-disclosure-access.js'
import { TaskSetSourceError } from './task-set-records.js'

import type { TaskSetKnowledgeAccess, TaskSetResolvedSource } from './task-set-access.js'

const readKnowledgeFileVersion = async (
  access: TaskSetKnowledgeAccess, source: Pick<TaskSetSource, 'pageId' | 'versionId'>,
  options: { requireSpaceRead?: boolean; humanFileTeamId?: string },
) => {
  const { prisma, organizationId, viewer } = access
  const page = await prisma.knowledgePage.findFirst({
    where: { id: source.pageId, organizationId, deletedAt: null,
      ...(options.humanFileTeamId ? { kind: 'file', teamId: options.humanFileTeamId, privateToAgentId: null } : {}),
    },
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
  return { page, space, version, attachmentId: version.attachmentId }
}

/** Download the exact human-readable file version within the selected team. */
export const readKnowledgeFileVersionAttachment = async (
  access: TaskSetKnowledgeAccess & { actorType: 'user' }, source: Pick<TaskSetSource, 'pageId' | 'versionId'>,
  teamId: string,
): Promise<string> => (await readKnowledgeFileVersion(access, source, { humanFileTeamId: teamId })).attachmentId

/** Exact-version content read and the retained provenance needed to publish a derived source. */
export const resolveKnowledgeFileVersionSource = async (
  access: TaskSetKnowledgeAccess, source: Pick<TaskSetSource, 'pageId' | 'versionId'>,
  options: { requireSpaceRead?: boolean } = {},
): Promise<TaskSetResolvedSource & {
  retainedBasisScopes: TaskSetDisclosure['basisScopes']; savedAt: string; native: boolean; draftRevision: number
}> => {
  const { page, space, version, attachmentId } = await readKnowledgeFileVersion(access, source, options)
  const home = space.ownerAgentId ? { scopeType: 'agent', scopeId: space.ownerAgentId }
    : scopeForVisibility({ ...space, visibility: space.visibility ?? 'project' })
  if (home.scopeType === UNKNOWN_SOURCE_SCOPE_TYPE) {
    throw new TaskSetSourceError('unclassified_input', 'The source home has no disclosure scope.')
  }
  return {
    attachmentId, draftRevision: version.draftRevision ?? 0,
    retainedBasisScopes: version.basisScopes, savedAt: version.createdAt, native: page.kind === 'spreadsheet',
    disclosure: {
      classified: true,
      basisScopes: [home, ...version.basisScopes],
      disclosureSources: version.disclosureSources,
    },
  }
}
