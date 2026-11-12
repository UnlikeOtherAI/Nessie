import { Prisma, type PrismaClient } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import { mapPage, mapVersion } from './native-mappers.js'
import { enrichKnowledgePageRecords } from './native-list-enrichment.js'
import { canReadKnowledgePageVersion } from './version-disclosure-access.js'
import { canReadPageMetadata } from './page-metadata-disclosure.js'
import { publishedPageProjection } from './published-page-projection.js'
import { releasedPublishedPage } from './project-body-projection.js'
import { readablePageTree } from './readable-page-tree.js'
import type { KnowledgePageTreeNode, KnowledgePageVersionRecord } from './types.js'

export type ListPageSummariesInput = {
  organizationId: string
  disclosureViewer?: DisclosureViewer
  includeArchived?: boolean
  /** Shared subtrees/Latest require full metadata authority, as their old reader did. */
  publishedProjection?: boolean
  /** Latest already has its row facts; its second read only settles authority. */
  includeRowFacts?: boolean
} & ({ spaceId: string; pageIds?: never } | { pageIds: readonly string[]; spaceId?: never })

// No version body, bodyRef, change comment, or historical scalar text crosses
// the query boundary. Every historical basis/source relation is still read.
const listingVersionSelect = {
  id: true, pageId: true, versionNumber: true, attachmentId: true,
  sourceContentHash: true, trust: true, origin: true, authorType: true,
  authorId: true, createdAt: true,
  basisScopes: { select: { scopeId: true, scopeType: true } },
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
} satisfies Prisma.KnowledgePageVersionSelect

const summaryInclude = {
  labels: { orderBy: { normalizedName: 'asc' as const } },
  publishedVersion: { select: listingVersionSelect },
  versions: { orderBy: { versionNumber: 'desc' as const }, take: 1, select: listingVersionSelect },
} satisfies Prisma.KnowledgePageInclude

const stripVersionContent = (version: KnowledgePageVersionRecord | null): KnowledgePageVersionRecord | null =>
  version ? { ...version, body: null, bodyRef: null, changeComment: null } : null

/** Exact list access with batched history proofs and selective published captions. */
export const listNativePageSummaries = async (
  prisma: PrismaClient, input: ListPageSummariesInput,
): Promise<KnowledgePageTreeNode[]> => {
  if (input.pageIds?.length === 0 || input.disclosureViewer?.kind === 'denied') return []
  const rows = await prisma.knowledgePage.findMany({
    where: {
      organizationId: input.organizationId,
      ...(input.spaceId ? { spaceId: input.spaceId } : { id: { in: [...input.pageIds ?? []] } }),
      deletedAt: null,
      ...(input.includeArchived ? {} : { status: { not: 'archived' as const } }),
    },
    include: summaryInclude,
    orderBy: [{ parentPageId: 'asc' }, { position: 'asc' }, { title: 'asc' }, { id: 'asc' }],
  })
  if (rows.length === 0) return []
  const history = await prisma.knowledgePageVersion.findMany({
    where: { pageId: { in: rows.map(page => page.id) }, page: { organizationId: input.organizationId } },
    select: { pageId: true, basisScopes: listingVersionSelect.basisScopes,
      disclosureSources: listingVersionSelect.disclosureSources },
  })
  const restricted = new Set<string>()
  for (const version of history) {
    if (input.disclosureViewer && !canReadKnowledgePageVersion(version, input.disclosureViewer)) {
      restricted.add(version.pageId)
    }
  }
  const pages: KnowledgePageTreeNode[] = rows.map(row => ({
    ...mapPage({ ...row,
      publishedVersion: row.publishedVersion
        ? { ...row.publishedVersion, body: null, bodyRef: null, changeComment: null } : null,
      versions: row.versions.map(version => ({ ...version, body: null, bodyRef: null, changeComment: null })),
    }), childPageIds: [],
  }))
  // Published-only captions must come from exact published text, never a hidden
  // draft title. Storage has no persisted caption: fetch only that exceptional
  // subset, in one batch. Ordinary rows do not hydrate bodies at all.
  const captionPages = input.publishedProjection === false ? [] : pages.filter(page =>
    restricted.has(page.id) && page.kind === 'document' && page.publishedVersion,
  )
  const viewer = input.disclosureViewer
  const projectIds = viewer && viewer.kind !== 'autonomous'
    ? viewer.scopes.filter(scope => scope.scopeType === 'project').map(scope => scope.scopeId) : []
  const releaseCandidates = captionPages.filter(page => viewer && page.publishedVersion
    && !canReadKnowledgePageVersion(page.publishedVersion, viewer))
  const teamId = viewer && 'teamId' in viewer ? viewer.teamId : null
  // This is only a candidate prefilter. Exact grant pins and the publisher's
  // current source authority are still checked by releasedPublishedPage below.
  const grants = releaseCandidates.length === 0 || projectIds.length === 0 || !teamId ? []
    : await prisma.disclosureGrant.findMany({ where: {
      organizationId: input.organizationId, audienceKind: 'project', audienceId: { in: projectIds },
      knowledgeVersionId: { in: releaseCandidates.map(page => page.publishedVersionId as string) },
      teamId,
      revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    }, select: { knowledgeVersionId: true } })
  const releasedCandidates = new Set(grants.map(grant => grant.knowledgeVersionId))
  const captionIds = captionPages.filter(page => viewer && page.publishedVersion
    && (canReadKnowledgePageVersion(page.publishedVersion, viewer)
      || releasedCandidates.has(page.publishedVersionId))).map(page => page.publishedVersionId as string)
  const captions = captionIds.length === 0 ? [] : await prisma.knowledgePageVersion.findMany({
    where: { id: { in: captionIds }, page: { organizationId: input.organizationId } },
    include: { basisScopes: true, disclosureSources: true },
  })
  const publishedById = new Map(captions.map(version => [version.id, mapVersion(version)]))
  const readable = await Promise.all(pages.map(async page => {
    if (!canReadPageMetadata(page, input.disclosureViewer ?? null)) return null
    if (!restricted.has(page.id)) return page
    if (input.publishedProjection === false || !input.disclosureViewer) return null
    const published = page.publishedVersionId ? publishedById.get(page.publishedVersionId) : undefined
    if (!published) return null
    const withPublished = { ...page, publishedVersion: published }
    if (canReadKnowledgePageVersion(published, input.disclosureViewer)) return publishedPageProjection(withPublished)
    // A reviewed project-body release is a separate live authority check. It
    // retains its existing grant/source revalidation; it never authorizes history.
    return releasedPublishedPage(prisma, withPublished, input.disclosureViewer)
  }))
  const allowed = readable.filter((page): page is KnowledgePageTreeNode => page !== null)
  const children = new Map<string, string[]>()
  for (const page of allowed) {
    if (page.parentPageId) children.set(page.parentPageId, [...children.get(page.parentPageId) ?? [], page.id])
  }
  const enriched = input.includeRowFacts === false ? []
    : await enrichKnowledgePageRecords(prisma, allowed.filter(page => !page.publishedReadOnly))
  const enrichedById = new Map(enriched.map(page => [page.id, page]))
  return readablePageTree(allowed.map(page => ({
    ...enrichedById.get(page.id) ?? page,
    latestVersion: stripVersionContent(page.latestVersion),
    publishedVersion: stripVersionContent(page.publishedVersion),
    childPageIds: children.get(page.id) ?? [],
  })))
}
