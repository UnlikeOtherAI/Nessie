import type { PrismaClient } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import type { TaskSetDisclosure, TaskSetSource } from '@nessie/schemas'
import { canWriteSpace, type SpaceViewer } from './access.js'
import { mapSpace, spaceInclude } from './native-mappers.js'
import { viewerHoldsPageShare } from './page-shares.js'
import { resolveKnowledgeFileVersionSource } from './document-version-source.js'
import { TaskSetSourceError } from './task-set-records.js'

export type TaskSetKnowledgeAccess = {
  prisma: PrismaClient
  organizationId: string
  actorType: 'user' | 'agent'
  viewer: SpaceViewer
  disclosureViewer: DisclosureViewer
}

export type TaskSetResolvedSource = { attachmentId: string; disclosure: TaskSetDisclosure }

/** Task-set adapter over the shared exact-version document source boundary. */
export const resolveTaskSetDocumentSource = async (
  access: TaskSetKnowledgeAccess, source: TaskSetSource,
): Promise<TaskSetResolvedSource> => {
  const { attachmentId, disclosure } = await resolveKnowledgeFileVersionSource(access, source)
  return { attachmentId, disclosure }
}

export type TaskSetArtifactDestination = {
  projectId: string
  teamId: string | null
  spaceId: string
  parentPageId: string | null
}

/** A folder edit share allows children; a root destination always requires the space's write grant. */
export const resolveTaskSetArtifactDestination = async (
  access: TaskSetKnowledgeAccess, destination: { spaceId: string; parentId?: string },
): Promise<TaskSetArtifactDestination> => {
  const { prisma, organizationId, viewer } = access
  const row = await prisma.knowledgeSpace.findFirst({
    where: { id: destination.spaceId, organizationId, deletedAt: null }, include: spaceInclude,
  })
  if (!row) throw new TaskSetSourceError('output_unavailable', 'The output destination is unavailable.')
  const space = mapSpace(row)
  let shared = false
  if (destination.parentId) {
    const parent = await prisma.knowledgePage.findFirst({
      where: {
        id: destination.parentId, spaceId: space.id, organizationId, deletedAt: null, status: { not: 'archived' },
      },
      select: {
        id: true, kind: true, status: true, deletedAt: true, sensitivityTier: true, privateToAgentId: true,
        projectId: true,
      },
    })
    if (!parent || parent.kind !== 'folder') {
      throw new TaskSetSourceError('output_unavailable', 'Choose an existing Documents folder.')
    }
    if (access.actorType === 'agent' && (parent.sensitivityTier === 'restricted'
      || (parent.privateToAgentId !== null && parent.privateToAgentId !== viewer.agent?.id))) {
      throw new TaskSetSourceError('authorization_lost', 'The output folder is not writable by this agent.')
    }
    shared = await viewerHoldsPageShare(prisma, {
      organizationId, actorType: access.actorType, page: { ...parent, deletedAt: null }, viewer, minimum: 'edit',
    })
  }
  if ((!canWriteSpace(space, viewer) && !shared) || (
    access.actorType === 'agent' && space.sensitivityTier === 'restricted'
  )) throw new TaskSetSourceError('authorization_lost', 'The output destination is not writable.')
  return {
    projectId: space.projectId, teamId: space.teamId ?? null,
    spaceId: space.id, parentPageId: destination.parentId ?? null,
  }
}
