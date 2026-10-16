import type { Prisma, PrismaClient } from '@prisma/client'
import {
  resolvePageLimit,
  type PaginationMeta,
  type PaginationParams,
} from '@nessie/schemas'

type NewsReadDb = Pick<PrismaClient, 'platformNewsArticle' | 'platformNewsReadState'>

/** No article content enters the globally observed attention read. */
export const readNewsAttention = async (prisma: NewsReadDb, userId: string) => {
  const state = await prisma.platformNewsReadState.findUnique({ where: { userId } })
  const [newest, unreadCount] = await Promise.all([
    prisma.platformNewsArticle.findFirst({
      where: { publicationVersion: { not: null } }, orderBy: { publicationVersion: 'desc' },
      select: { id: true, title: true, publicationVersion: true },
    }),
    prisma.platformNewsArticle.count({
      where: { publicationVersion: { gt: state?.lastSeenPublicationVersion ?? 0 } },
    }),
  ])
  return { newest, unreadCount, notificationsMuted: state?.notificationsMuted ?? false }
}

export const NEWS_ARTICLE_PAGE_SELECT = {
  id: true, title: true, body: true, imageUrl: true, youtubeUrl: true, publishedAt: true,
  publicationVersion: true, createdAt: true, updatedAt: true,
} satisfies Prisma.PlatformNewsArticleSelect

// Publication versions, rather than creation dates, order an archive containing
// republished drafts. The opaque cursor is that existing unique sequence value.
export const readNewsPage = async (prisma: Pick<NewsReadDb, 'platformNewsArticle'>, query: PaginationParams) => {
  const limit = resolvePageLimit(query.limit)
  const backward = query.direction === 'backward'
  const version = query.cursor ? Number(query.cursor) : null
  if (version !== null && (!Number.isSafeInteger(version) || version < 1)) {
    throw new Error('Invalid news publication cursor')
  }
  const rows = await prisma.platformNewsArticle.findMany({
    where: { publicationVersion: version === null ? { not: null } : backward ? { gt: version } : { lt: version } },
    orderBy: { publicationVersion: backward ? 'asc' : 'desc' },
    take: limit + 1,
    select: NEWS_ARTICLE_PAGE_SELECT,
  })
  const extra = rows.length > limit
  const data = rows.slice(0, limit)
  if (backward) data.reverse()
  const first = data.at(0)?.publicationVersion
  const last = data.at(-1)?.publicationVersion
  const hasMore = backward ? Boolean(version && last) : extra
  const meta: PaginationMeta = {
    hasMore,
    nextCursor: hasMore && last ? String(last) : null,
    prevCursor: (backward ? extra : version !== null) && first ? String(first) : null,
  }
  return { data, meta }
}
