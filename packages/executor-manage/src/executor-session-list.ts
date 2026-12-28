import { Prisma, type PrismaClient } from '@prisma/client'
import {
  buildPage, decodeKeysetCursor, resolvePageLimit,
  type AuthorizedActionContext, type PaginationParams, type NativeSessionSource,
} from '@nessie/schemas'
import { sessionAccessWhere, sessionSummary, sessionSummarySelect } from './executor-session-access.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'

type SessionPageQuery = PaginationParams & { includeTotal?: boolean; sessionIds?: string[]; preceding?: number }

const sessionPage = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, access: Prisma.ExecutorHostSessionWhereInput,
  executorId: string | undefined, query: SessionPageQuery, nativeSource?: NativeSessionSource,
) => {
  const limit = resolvePageLimit(query.limit)
  const cursor = decodeKeysetCursor(query.cursor)
  const [cursorExecutor, cursorSession] = cursor?.id.split(':') ?? []
  const hasCursor = Boolean(cursor && cursorExecutor && cursorSession)
  const backward = query.direction === 'backward'
  const comparison = backward ? 'gt' : 'lt'
  const where: Prisma.ExecutorHostSessionWhereInput = {
    AND: [access, ...(executorId ? [{ executorId }] : []),
      ...(query.sessionIds ? [{ sessionId: { in: query.sessionIds } }] : []),
      // An original T3 mapping always wins over the provider used by its turn.
      ...(nativeSource ? [{ t3Source: { is: null }, agent: nativeSource }] : [])],
  }
  const boundary: Prisma.ExecutorHostSessionWhereInput = hasCursor && cursor ? { OR: [
    { reportedAt: { [comparison]: cursor.createdAt } },
    { reportedAt: cursor.createdAt, executorId: { [comparison]: cursorExecutor } },
    { reportedAt: cursor.createdAt, executorId: cursorExecutor, sessionId: { [comparison]: cursorSession } },
  ] } : {}
  const read = prisma.executorHostSession.findMany({
    where: { AND: [where, boundary] }, take: limit + 1,
    orderBy: [{ reportedAt: backward ? 'asc' : 'desc' }, { executorId: backward ? 'asc' : 'desc' },
      { sessionId: backward ? 'asc' : 'desc' }],
    select: { ...sessionSummarySelect, executorId: true,
      executor: { select: { label: true, pairingOwnerUserId: true } } },
  })
  // reportedAt moves on sync. Verify the keyset boundary in the same snapshot
  // as the continuation so a newly promoted row cannot silently disappear.
  const checkBoundary = hasCursor && query.preceding !== undefined
  const countWhere = checkBoundary ? { AND: [where, { NOT: boundary }] } : where
  const [count, rows] = query.includeTotal !== false || checkBoundary
    ? await prisma.$transaction([prisma.executorHostSession.count({ where: countWhere }), read],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
    : [undefined, await read] as const
  if (checkBoundary && count !== query.preceding) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_INVALID, 'The session list changed. Refresh to continue.')
  }
  const total = query.includeTotal !== false ? count : undefined
  const page = buildPage({ rows: rows.map((row) => ({ ...row,
    createdAt: row.reportedAt, id: `${row.executorId}:${row.sessionId}`,
  })), total, limit, direction: query.direction, hasCursor })
  return { meta: page.meta, data: page.data.map(row => ({
    ...sessionSummary(row), executorId: row.executorId, executorLabel: row.executor.label,
    shared: row.executor.pairingOwnerUserId !== actor.actor.actorId,
  })) }
}

/** The full list includes its exact total. Internal cursor walks can omit the count. */
export const listExecutorHostSessions = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId?: string,
  query: SessionPageQuery = {},
  nativeSource?: NativeSessionSource,
) => sessionPage(prisma, actor, await sessionAccessWhere(prisma, actor), executorId, query, nativeSource)

/** One catalogue request, one live grant. A continuation always starts a new request. */
export const catalogSessionPages = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string | undefined,
  sources: readonly { source: NativeSessionSource; cursor?: string; preceding?: number }[], limit: number,
) => {
  if (!sources.length) return []
  const access = await sessionAccessWhere(prisma, actor)
  return Promise.all(sources.map(async ({ source, cursor, preceding }) => ({
    source, preceding: cursor ? preceding : 0,
    page: await sessionPage(prisma, actor, access, executorId,
      { limit, cursor, preceding, includeTotal: false }, source),
  })))
}
