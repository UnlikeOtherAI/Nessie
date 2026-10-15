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
  return prisma.$transaction(async (tx) => {
    const total = await tx.thread.count({ where })
    const rows = await tx.thread.findMany({ where: { AND: [where, boundary] }, take: limit + 1,
      orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }],
      select: { id: true, title: true, createdAt: true },
    })
    const page = buildPage({ rows, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
    // Prisma's default nested-relation strategy takes per parent in memory:
    // messages: { take: 1 } still reads every matching message for those threads.
    // Aggregate in PostgreSQL instead: the result is at most one timestamp per
    // returned thread, and neither message ids nor bodies are materialized here.
    const updates = page.data.length ? await tx.message.groupBy({
      by: ['threadId'], where: { ...commsActivityUpdateWhere, threadId: { in: page.data.map((row) => row.id) } },
      _max: { createdAt: true },
    }) : []
    const updateAt = new Map(updates.map((row) => [row.threadId, row._max.createdAt]))
    return { data: { label: admitted.endpoint.label, threads: page.data.map((row) => ({
      id: row.id, title: row.title, createdAt: row.createdAt.toISOString(),
      lastUpdateAt: updateAt.get(row.id)?.toISOString() ?? null,
    })) }, meta: page.meta }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
}
