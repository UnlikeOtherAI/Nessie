import type { PrismaClient } from '@prisma/client'
import { canReadSpace, canWriteSpace, type SpaceViewer, type SpaceViewerPrincipal } from './access.js'
import { KnowledgeConflictError } from './errors.js'
import { admitCreationSpace } from './native-create-space.js'
import { createPageInTransaction } from './native-page-create.js'
import { fetchPage } from './native-page-read.js'
import { mapSpace, spaceInclude } from './native-mappers.js'
import { getMutablePage } from './page-write-admission.js'
import { lockKnowledgeFolderName, tryLockKnowledgeTreeMoves } from './native-tree-lock.js'
import type { KnowledgeSpaceRecord } from './types.js'

/** Request-local race check; never a grant or a persisted audience copy. */
export const knowledgeFolderAudienceKey = (space: KnowledgeSpaceRecord): string => JSON.stringify([
  space.organizationId, space.projectId, space.teamId, space.channelId, space.userId, space.visibility,
  space.ownerAgentId, space.privateToAgentId, space.sensitivityTier, space.createdBy,
  [...space.memberUserIds].sort(), [...space.memberAgentIds].sort(),
])

/** Extra Documents readers must be proved before a project-source title is public metadata. */
export const loadKnowledgeFolderAudience = async (
  db: Pick<PrismaClient, 'project' | 'knowledgePageShare'>, space: KnowledgeSpaceRecord,
) => {
  const [project, shareCount] = await Promise.all([
    db.project.findFirst({ where: { id: space.projectId, organizationId: space.organizationId, deletedAt: null },
      select: { visibility: true, members: { select: { userId: true }, orderBy: { userId: 'asc' }, take: 501 } } }),
    // Any retained share makes the extra audience unproved. This deliberately
    // includes ancestor-folder shares and avoids guessing their recipients.
    db.knowledgePageShare.count({ where: { organizationId: space.organizationId, spaceId: space.id } }),
  ])
  if (!project) throw new KnowledgeConflictError('The Documents project is unavailable.')
  const projectMemberIds = project.members.map(member => member.userId)
  return { projectVisibility: project.visibility, projectMemberIds,
    complete: project.members.length <= 500, hasShares: shareCount > 0,
    key: JSON.stringify([knowledgeFolderAudienceKey(space), project.visibility, projectMemberIds, shareCount > 0]) }
}

const inaccessible = () => new KnowledgeConflictError('The folder or its Documents space is not accessible.')
const assertPageAccess = (
  page: { sensitivityTier?: string; privateToAgentId?: string | null }, principal: SpaceViewerPrincipal,
) => {
  const privateOwner = page.privateToAgentId ?? null
  if (principal.actorType === 'agent' && (page.sensitivityTier === 'restricted'
    || privateOwner !== null && privateOwner !== principal.actorId)) throw inaccessible()
}

/** One exact sibling name, serialized with ordinary Documents creation and tree moves. */
export const ensureKnowledgeFolder = async (
  prisma: PrismaClient,
  input: { organizationId: string; spaceId: string; parentPageId?: string; title: string;
    createdBy: string; viewer: SpaceViewer; expectedAudience?: string;
    principal: Exclude<SpaceViewerPrincipal, { actorType: 'service' }> },
) => {
  const title = input.title.trim()
  if (!title || title.length > 200 || title === '.' || title === '..' || /[\\/\u0000-\u001f\u007f]/.test(title)) {
    throw new KnowledgeConflictError('Use one folder name of 1–200 characters, without path separators or control characters.')
  }
  return prisma.$transaction(async tx => {
    const loadSpace = async () => {
      const row = await tx.knowledgeSpace.findFirst({
        where: { id: input.spaceId, organizationId: input.organizationId, deletedAt: null }, include: spaceInclude,
      })
      if (!row) throw inaccessible()
      const space = mapSpace(row)
      if (!canReadSpace(space, input.viewer) || !canWriteSpace(space, input.viewer)) throw inaccessible()
      return space
    }
    await loadSpace()
    await lockKnowledgeFolderName(tx, input.spaceId, input.parentPageId, title)
    // Parent source-policy/page locks precede the shared tree lock, like normal moves.
    const parent = input.parentPageId ? await getMutablePage(tx, input.organizationId, input.parentPageId) : null
    if (input.parentPageId && (!parent || parent.spaceId !== input.spaceId || parent.kind !== 'folder')) {
      throw inaccessible()
    }
    if (parent) assertPageAccess(parent, input.principal)
    let space = await loadSpace()
    const privateToAgentId = parent?.privateToAgentId ?? space.privateToAgentId
    await admitCreationSpace(tx, { ...input, privateToAgentId })
    space = await loadSpace()
    if (input.expectedAudience !== undefined
      && input.expectedAudience !== (await loadKnowledgeFolderAudience(tx, space)).key) {
      throw new KnowledgeConflictError('Documents access changed. Retry the folder operation.')
    }
    if (!await tryLockKnowledgeTreeMoves(tx, input.spaceId)) {
      throw new KnowledgeConflictError('Documents folders are changing. Retry the folder operation.')
    }
    const matches = await tx.knowledgePage.findMany({ where: {
      organizationId: input.organizationId, spaceId: input.spaceId, parentPageId: input.parentPageId ?? null,
      title, deletedAt: null, status: { not: 'archived' },
    }, take: 3, select: { id: true, kind: true, sensitivityTier: true, privateToAgentId: true } })
    for (const match of matches) assertPageAccess(match, input.principal)
    if (matches.length > 1 || matches.some(match => match.kind !== 'folder')) {
      throw new KnowledgeConflictError('That name has conflicting live items. Choose another folder name or resolve them in Documents.')
    }
    if (matches[0]) {
      const page = await fetchPage(tx, input.organizationId, matches[0].id)
      if (!page || page.kind !== 'folder' || page.parentPageId !== (input.parentPageId ?? null)
        || page.title !== title || page.status === 'archived') throw inaccessible()
      assertPageAccess(page, input.principal)
      return { page, space, reused: true }
    }
    const sensitivity = ['normal', 'sensitive', 'restricted'] as const
    const sensitivityTier = sensitivity[Math.max(sensitivity.indexOf(space.sensitivityTier ?? 'normal'),
      parent ? sensitivity.indexOf(parent.sensitivityTier) : 0)]!
    const page = await createPageInTransaction(tx, {}, {
      organizationId: input.organizationId, projectId: space.projectId, spaceId: space.id,
      parentPageId: input.parentPageId, title, kind: 'folder', createdBy: input.createdBy,
      authorId: input.createdBy, authorType: input.principal.actorType,
      privateToAgentId, sensitivityTier,
    })
    return { page, space, reused: false }
  })
}
