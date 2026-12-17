import { Prisma } from '@prisma/client'
import { currentVersionOrder } from './version-order.js'
import type {
  KnowledgePageRecord,
  KnowledgePageVersionRecord,
  KnowledgeSpaceRecord,
} from './types.js'

export const activePublicLinkCount = {
  publicLinks: { where: { revokedAt: null, teamId: { not: null } } },
} satisfies Prisma.KnowledgePageCountOutputTypeSelect

export const pageInclude = {
  _count: { select: activePublicLinkCount },
  labels: { orderBy: { normalizedName: 'asc' as const } },
  publishedVersion: {
    include: { basisScopes: true, disclosureSources: true },
  },
  versions: {
    orderBy: currentVersionOrder,
    take: 1,
    include: { basisScopes: true, disclosureSources: true },
  },
} satisfies Prisma.KnowledgePageInclude

export type PageRow = Prisma.KnowledgePageGetPayload<{ include: typeof pageInclude }>

export const spaceInclude = {
  // The agent owns its home's caption as well as its stable identity. Never
  // expose the creation-time space name after the agent has been renamed.
  ownerAgent: { select: { name: true } },
  members: { select: { userId: true, agentId: true } },
} satisfies Prisma.KnowledgeSpaceInclude

export type SpaceRow = Prisma.KnowledgeSpaceGetPayload<{ include: typeof spaceInclude }>

const toJsonRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const toIso = (value: Date | null): string | null => value?.toISOString() ?? null

export const versionInclude = {
  basisScopes: true,
  disclosureSources: true,
} satisfies Prisma.KnowledgePageVersionInclude

type VersionRow = Prisma.KnowledgePageVersionGetPayload<{ include: typeof versionInclude }>
// Mapping needs the disclosure facts, never relation bookkeeping columns.
// Full readers and metadata projections share this exact fail-closed mapper.
type VersionMappingRow = Pick<VersionRow,
  | 'id' | 'pageId' | 'versionNumber' | 'body' | 'bodyRef' | 'attachmentId' | 'sourceContentHash'
  | 'trust' | 'origin' | 'authorType' | 'authorId' | 'changeComment' | 'createdAt'
> & {
  draftRevision?: number
  basisScopes: Array<Pick<VersionRow['basisScopes'][number], 'scopeId' | 'scopeType'>>
  disclosureSources: Array<Pick<VersionRow['disclosureSources'][number], 'sourceAuthorUserId' | 'sourceChannelId'>>
}
type PageMappingRow = Omit<PageRow, 'versions' | 'publishedVersion' | '_count'> & {
  versions: VersionMappingRow[]
  publishedVersion: VersionMappingRow | null
  _count?: Record<string, number>
}

export const mapVersion = (version: VersionMappingRow | null): KnowledgePageVersionRecord | null =>
  version ? {
        id: version.id,
        pageId: version.pageId,
        versionNumber: version.versionNumber,
        draftRevision: version.draftRevision ?? 0,
        body: version.body,
        bodyRef: version.bodyRef,
        attachmentId: version.attachmentId,
        sourceContentHash: version.sourceContentHash,
        trust: version.trust,
        origin: version.origin,
        authorType: version.authorType,
        authorId: version.authorId,
        changeComment: version.changeComment,
        createdAt: version.createdAt.toISOString(),
  // A native reader that omitted these relations cannot establish whether the
  // version is ordinary legacy content or private-derived with lost lineage.
  // Throw before mapping so a new projection fails closed instead of silently
  // treating missing metadata as an unrestricted empty basis.
  basisScopes: (() => {
    if (!Array.isArray(version.basisScopes)) {
      throw new Error('Knowledge version disclosure basis projection is missing.')
    }
    return version.basisScopes.map((scope) => ({
    scopeId: scope.scopeId,
    scopeType: scope.scopeType,
    }))
  })(),
  disclosureSources: (() => {
    if (!Array.isArray(version.disclosureSources)) {
      throw new Error('Knowledge version disclosure source projection is missing.')
    }
    return version.disclosureSources.map((source) => ({
    sourceAuthorUserId: source.sourceAuthorUserId,
    sourceChannelId: source.sourceChannelId,
    }))
  })(),
      }
    : null

export const mapSpace = (space: SpaceRow): KnowledgeSpaceRecord => ({
  id: space.id,
  name: space.ownerAgent ? `${space.ownerAgent.name} — Documents` : space.name,
  description: space.description,
  metadata: toJsonRecord(space.metadata),
  ownerAgentId: space.ownerAgentId,
  writeRestricted: space.writeRestricted,
  memberUserIds: space.members
    .map((member) => member.userId)
    .filter((id): id is string => id !== null),
  memberAgentIds: space.members
    .map((member) => member.agentId)
    .filter((id): id is string => id !== null),
  organizationId: space.organizationId,
  projectId: space.projectId,
  teamId: space.teamId,
  channelId: space.channelId,
  threadId: space.threadId,
  userId: space.userId,
  visibility: space.visibility,
  sensitivityTier: space.sensitivityTier,
  privateToAgentId: space.privateToAgentId,
  createdBy: space.createdBy,
  deletedAt: toIso(space.deletedAt),
  createdAt: space.createdAt.toISOString(),
  updatedAt: space.updatedAt.toISOString(),
})

export const mapPage = (page: PageMappingRow): KnowledgePageRecord => ({
  id: page.id,
  spaceId: page.spaceId,
  title: page.title,
  summary: page.summary,
  metadata: toJsonRecord(page.metadata),
  documentRole: page.documentRole,
  kind: page.kind,
  parentPageId: page.parentPageId,
  position: page.position,
  status: page.status,
  taskId: page.taskId,
  labels: page.labels.map((label) => label.name),
  latestVersion: mapVersion(page.versions[0] ?? null),
  publishedVersion: mapVersion(page.publishedVersion),
  publishedVersionId: page.publishedVersionId,
  ...(typeof page._count?.publicLinks === 'number' ? { sharedByLink: page._count.publicLinks > 0 } : {}),
  revision: page.revision,
  organizationId: page.organizationId,
  projectId: page.projectId,
  teamId: page.teamId,
  channelId: page.channelId,
  threadId: page.threadId,
  userId: page.userId,
  visibility: page.visibility,
  sensitivityTier: page.sensitivityTier,
  privateToAgentId: page.privateToAgentId,
  createdBy: page.createdBy,
  deletedAt: toIso(page.deletedAt),
  createdAt: page.createdAt.toISOString(),
  updatedAt: page.updatedAt.toISOString(),
})
