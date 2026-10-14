import { Prisma, type PrismaClient } from '@prisma/client'
import {
  buildPage, decodeKeysetCursor, resolvePageLimit, type AuthorizedActionContext, type PaginationParams,
} from '@nessie/schemas'
import { commsActivityUpdateWhere, findCommsActivityRoom } from './account-activity.js'

/** Only reviewable work is listed; kickoff-only threads remain available by exact link. */
export const listCommsActivityHistory = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpointId: string, query: PaginationParams,
) => {
  const admitted = await findCommsActivityRoom(prisma, actor, endpointId)
  if (!admitted) return null
  const where: Prisma.ThreadWhereInput = {
    channelId: admitted.room.id, messages: { some: commsActivityUpdateWhere },
  }
  const cursor = decodeKeysetCursor(query.cursor)
  const backward = query.direction === 'backward'
  const boundary: Prisma.ThreadWhereInput = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const limit = resolvePageLimit(query.limit)
  const [total, rows] = await prisma.$transaction([
    prisma.thread.count({ where }),
    prisma.thread.findMany({ where: { AND: [where, boundary] }, take: limit + 1,
      orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }],
      select: { id: true, title: true, createdAt: true, messages: {
        // Never disclose the internal prompt or misrepresent it as an agent update.
        where: commsActivityUpdateWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { createdAt: true },
      } },
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const page = buildPage({ rows, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
  return { data: { label: admitted.endpoint.label, threads: page.data.map((row) => ({
    id: row.id, title: row.title, createdAt: row.createdAt.toISOString(),
    lastUpdateAt: row.messages[0]?.createdAt.toISOString() ?? null,
  })) }, meta: page.meta }
}
