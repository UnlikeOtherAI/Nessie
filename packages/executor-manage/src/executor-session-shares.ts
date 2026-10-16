import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { buildPage, decodeKeysetCursor, resolvePageLimit,
  type AuthorizedActionContext, type PaginationParams } from '@nessie/schemas'

import { lockExecutorMutation } from './executor-access-mutations.js'
import type { ExecutorAuthorizationRead } from './executor-access.js'
import type { AuthorizeCurrentExecutorTeamPeople } from './executor-sharing.js'
import { requireHostSession, sessionAccessWhere, sessionNotFound, sessionSummary, type HostSessionId } from './executor-session-access.js'

export const listExecutorHostSessions = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId?: string, query: PaginationParams = {},
) => {
  const limit = resolvePageLimit(query.limit)
  const cursor = decodeKeysetCursor(query.cursor)
  const [cursorExecutor, cursorSession] = cursor?.id.split(':') ?? []
  const hasCursor = Boolean(cursor && cursorExecutor && cursorSession)
  const backward = query.direction === 'backward'
  const comparison = backward ? 'gt' : 'lt'
  const where: Prisma.ExecutorHostSessionWhereInput = {
    AND: [await sessionAccessWhere(prisma, actor), ...(executorId ? [{ executorId }] : [])],
  }
  const boundary: Prisma.ExecutorHostSessionWhereInput = hasCursor && cursor ? { OR: [
    { reportedAt: { [comparison]: cursor.createdAt } },
    { reportedAt: cursor.createdAt, executorId: { [comparison]: cursorExecutor } },
    { reportedAt: cursor.createdAt, executorId: cursorExecutor, sessionId: { [comparison]: cursorSession } },
  ] } : {}
  const [total, rows] = await prisma.$transaction([
    prisma.executorHostSession.count({ where }),
    prisma.executorHostSession.findMany({
      where: { AND: [where, boundary] }, take: limit + 1,
      orderBy: [{ reportedAt: backward ? 'asc' : 'desc' }, { executorId: backward ? 'asc' : 'desc' },
        { sessionId: backward ? 'asc' : 'desc' }],
      include: { executor: { select: { label: true, pairingOwnerUserId: true } } },
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const page = buildPage({ rows: rows.map((row) => ({ ...row,
    createdAt: row.reportedAt, id: `${row.executorId}:${row.sessionId}`,
  })), total, limit, direction: query.direction, hasCursor })
  return { meta: page.meta, data: page.data.map((row) => ({
    ...sessionSummary(row), executorId: row.executorId, executorLabel: row.executor.label,
    shared: row.executor.pairingOwnerUserId !== actor.actor.actorId,
  })) }
}

export const listExecutorSessionShares = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: HostSessionId,
  people: readonly { userId: string; displayName: string | null; email: string | null }[],
) => {
  await requireHostSession(prisma, actor, input, true)
  const shares = await prisma.executorHostSessionShare.findMany({
    where: input, select: { userId: true },
    orderBy: { createdAt: 'asc' },
  })
  const liveById = new Map(people.map((person) => [person.userId, person]))
  return shares.flatMap(({ userId }) => {
    const person = liveById.get(userId)
    return person ? [{ userId, displayName: person.displayName, email: person.email }] : []
  })
}

/** The pairing owner's explicit grant; recipients must be present in the current selected-team roster. */
export const changeExecutorSessionShare = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: HostSessionId,
  change: { shareUserId: string } | { removeUserId: string },
  authorizationRead: ExecutorAuthorizationRead,
  authorizeCurrentTeamPeople: AuthorizeCurrentExecutorTeamPeople,
) => prisma.$transaction(async (tx) => {
  await lockExecutorMutation(tx, input.executorId)
  await requireHostSession(tx, actor, input, true, authorizationRead)
  const subjectUserId = 'shareUserId' in change ? change.shareUserId : change.removeUserId
  const currentPeople = await authorizeCurrentTeamPeople(tx, {
    actorUserId: actor.actor.actorId,
    organizationId: actor.tenant.organizationId,
    subjectUserId,
    teamId: actor.tenant.teamId ?? '',
    uoaIdentity: actor.actionContext.uoaIdentity,
  })
  if (!currentPeople || currentPeople.actor.userId !== actor.actor.actorId) throw sessionNotFound()
  let userId: string
  if ('shareUserId' in change) {
    userId = change.shareUserId
    if (currentPeople.subject?.userId !== userId) throw sessionNotFound()
    if (userId === actor.actor.actorId) return
    await tx.executorHostSessionShare.upsert({
      where: { executorId_sessionId_userId: { ...input, userId } },
      create: { ...input, userId }, update: {},
    })
  } else {
    userId = change.removeUserId
    await tx.executorHostSessionShare.deleteMany({ where: { ...input, userId } })
  }
  await writeAuditEntryInTransaction(tx, {
    action: 'shareUserId' in change ? 'executor.session.shared' : 'executor.session.share_revoked',
    actorId: actor.actor.actorId, actorType: 'user', organizationId: actor.tenant.organizationId,
    metadata: { executorId: input.executorId, userId }, outcome: 'success',
    requestId: actor.actionContext.requestId, resourceId: input.sessionId, resourceType: 'executor_host_session',
  })
})
