import type { PrismaClient } from '@prisma/client'
import {
  canReadSpace,
  mapPage,
  pageInclude,
  sharedSubtreePageIds,
  viewerHoldsPageShare,
  type KnowledgePageRecord,
  type KnowledgeProvider,
  type SpaceViewer,
} from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'

/**
 * List a shared folder's children when the recipient cannot read its space.
 * Null leaves access handling to the ordinary space route.
 */
export const listSharedRootSubtree = async (
  prisma: PrismaClient,
  provider: KnowledgeProvider,
  input: {
    actorContext: AuthorizedActionContext
    viewer: SpaceViewer
    spaceId: string
    rootPageId: string
    summaries?: boolean
  },
): Promise<{ pages: KnowledgePageRecord[]; truncated: boolean } | null> => {
  const { organizationId } = input.actorContext.tenant
  const space = await provider.getSpace(organizationId, input.spaceId)
  if (!space || canReadSpace(space, input.viewer)) return null
  const root = await provider.getPage(organizationId, input.rootPageId)
  if (!root || root.spaceId !== input.spaceId) return null
  const holds = await viewerHoldsPageShare(prisma, {
    organizationId,
    actorType: input.actorContext.actor.actorType,
    page: root,
    viewer: input.viewer,
    minimum: 'view',
  })
  if (!holds) return null
  const { pageIds, truncated } = await sharedSubtreePageIds(prisma, {
    organizationId,
    rootPageId: input.rootPageId,
  })
  if (input.summaries) {
    return { pages: await provider.listPageSummaries({
      organizationId,
      pageIds,
      disclosureViewer: input.viewer.disclosureViewer ?? undefined,
      publishedProjection: false,
    }), truncated }
  }
  const rows = await prisma.knowledgePage.findMany({
    where: { id: { in: pageIds }, organizationId, deletedAt: null, status: { not: 'archived' } },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    include: pageInclude,
  })
  return { pages: rows.map(mapPage), truncated }
}

/** The `?sharedRootPageId=` query value, or null when absent or not a UUID. */
export const readSharedRootPageId = (query: unknown): string | null => {
  const value = (query as { sharedRootPageId?: unknown } | null)?.sharedRootPageId
  if (typeof value !== 'string') return null
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ? value
    : null
}
