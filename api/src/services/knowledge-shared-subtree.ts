import {
  canReadSpace, mapPage, pageInclude, sharedSubtreePageIds, viewerHoldsPageShare,
  type KnowledgePageRecord, type KnowledgeProvider, type SpaceViewer,
} from '@nessie/knowledge'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** A share grants its own subtree, never the private containing space. */
export const listSharedRootSubtree = async (
  prisma: PrismaClient,
  provider: KnowledgeProvider,
  input: {
    actorContext: Pick<AuthorizedActionContext, 'actor' | 'tenant'>
    viewer: SpaceViewer
    spaceId: string
    rootPageId: string
    summaries?: boolean
  },
): Promise<{ pages: KnowledgePageRecord[]; truncated: boolean } | null> => {
  const { organizationId } = input.actorContext.tenant
  const space = await provider.getSpace(organizationId, input.spaceId)
  if (!space) return null
  if (canReadSpace(space, input.viewer)) return null
  // A subtree summary needs the root's share facts, never its current bodies.
  // The full legacy read keeps its existing provider contract; native subtree
  // traversal below already owns the summary's scoped database facts.
  const root = input.summaries ? await prisma.knowledgePage.findFirst({
    where: { id: input.rootPageId, organizationId, deletedAt: null },
    select: { id: true, spaceId: true, projectId: true, status: true },
  }).then(page => page ? { ...page, deletedAt: null } : null)
    : await provider.getPage(organizationId, input.rootPageId)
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
