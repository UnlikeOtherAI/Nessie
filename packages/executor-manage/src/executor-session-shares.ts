import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { buildPage, decodeKeysetCursor, resolvePageLimit,
  type AuthorizedActionContext, type PaginationParams, type NativeSessionSource } from '@nessie/schemas'

import { requireHostSession, sessionAccessWhere, sessionNotFound, sessionSummary, type HostSessionId } from './executor-session-access.js'
import { lockExecutorMutation } from './executor-access-mutations.js'
import { readExecutorSharingPeople, type PreparedExecutorSharingPeople } from './executor-sharing-people.js'
import { executorAssignmentTargetSubject, lockExecutorAssignmentAuthority,
  prepareExecutorAssignmentActor } from './executor-private-assignment-authority.js'
import { executorPrivateSessionOwnerScope } from './executor-private-session-owner.js'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { readT3SessionLists } from './t3-local-sessions.js'

export const listExecutorHostSessions = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId?: string, query: PaginationParams = {},
  nativeSource?: NativeSessionSource, encryption?: EncryptionKeyRingInput,
) => {
  const limit = resolvePageLimit(query.limit)
  const cursor = decodeKeysetCursor(query.cursor)
  const [cursorExecutor, cursorSession] = cursor?.id.split(':') ?? []
  const hasCursor = Boolean(cursor && cursorExecutor && cursorSession)
  const backward = query.direction === 'backward'
  const comparison = backward ? 'gt' : 'lt'
  const where: Prisma.ExecutorHostSessionWhereInput = {
    AND: [await sessionAccessWhere(prisma, actor), ...(executorId ? [{ executorId }] : []),
      // An original T3 mapping always wins over the provider used by its turn.
      ...(nativeSource ? [{ t3Source: { is: null }, agent: nativeSource }] : [])],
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
      include: { executor: { select: { label: true, pairingOwnerUserId: true } },
        t3Source: { select: { sourceState: true, environmentId: true, threadId: true } } },
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const page = buildPage({ rows: rows.map((row) => ({ ...row,
    createdAt: row.reportedAt, id: `${row.executorId}:${row.sessionId}`,
  })), total, limit, direction: query.direction, hasCursor })
  const machines = [...new Set(page.data.flatMap(row => row.t3Source ? [row.executorId] : []))]
  const lists = encryption ? await Promise.all(machines.map(id =>
    readT3SessionLists(prisma, encryption, actor, id))) : []
  const snapshots = new Map(lists.flatMap(group => group.map(list => [list.executorId, list.snapshot] as const)))
  return { meta: page.meta, data: page.data.map(row => {
    const source = row.t3Source
    const snapshot = snapshots.get(row.executorId)
    const live = source && snapshot?.environmentId === source.environmentId
      ? snapshot.rows.find(item => item.id === source.threadId) : undefined
    return {
      ...sessionSummary(row), executorId: row.executorId, executorLabel: row.executor.label,
      shared: row.executor.pairingOwnerUserId !== actor.actor.actorId,
      ...(live ? { organize: { settled: live.settled, settledAt: live.settledAt, archived: live.archived,
        archivedAt: live.archivedAt, pinned: live.pinned, pinnedAt: live.pinnedAt, snoozed: live.snoozed,
        snoozedUntil: live.snoozedUntil, group: live.group } }
        : source && ['active', 'archived'].includes(source.sourceState)
          ? { organize: { archived: source.sourceState === 'archived' } } : {}),
    }
  }) }
}

export const listExecutorSessionShares = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: HostSessionId,
) => {
  await requireHostSession(prisma, actor, input, true)
  if (actor.actionContext.uoaIdentity) {
    return (await prisma.executorHostSessionShare.findMany({
      where: { ...input, invalidatedAt: null }, select: { userId: true }, orderBy: { createdAt: 'asc' },
    })).map(({ userId }) => ({ userId, displayName: null, email: '' }))
  }
  return (await prisma.executorHostSessionShare.findMany({
    where: { ...input, user: { uoaSub: null } },
    include: { user: { select: { id: true, displayName: true, email: true } } },
    orderBy: { createdAt: 'asc' },
  })).map(({ user }) => ({ userId: user.id, displayName: user.displayName, email: user.email ?? '' }))
}

/** An output-only grant to a current person in the selected team. */
export const changeExecutorSessionShare = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: HostSessionId,
  change: { email: string } | { userId: string } | { removeUserId: string },
  preparedPeople?: PreparedExecutorSharingPeople,
) => {
  actor = await prepareExecutorAssignmentActor(prisma, actor)
  return prisma.$transaction(async (tx) => {
    await lockExecutorMutation(tx, input.executorId)
    await lockExecutorAssignmentAuthority(tx, actor,
      'userId' in change ? [change.userId] : 'removeUserId' in change ? [change.removeUserId] : [])
    await requireHostSession(tx, actor, input, true)
    const original = await executorPrivateSessionOwnerScope(tx, actor, input.executorId, 'read')
    if (!original) throw sessionNotFound()
    let userId: string
    if (!('removeUserId' in change)) {
      if (actor.actionContext.uoaIdentity) {
        const people = readExecutorSharingPeople(preparedPeople, actor)
        if (!('userId' in change) || !people.some(person => person.userId === change.userId)) throw sessionNotFound()
        userId = change.userId
      } else {
        if (!('email' in change)) throw sessionNotFound()
        const member = await tx.organizationMember.findFirst({
          where: { organizationId: actor.tenant.organizationId, deactivatedAt: null,
            user: { uoaSub: null, email: { equals: change.email.trim(), mode: 'insensitive' } } },
          select: { userId: true },
        })
        if (!member) throw sessionNotFound()
        userId = member.userId
      }
      if (userId === actor.actor.actorId) return
      const targetSubject = actor.actionContext.uoaIdentity
        ? await executorAssignmentTargetSubject(tx, actor, userId, preparedPeople) : null
      const provenance = actor.actionContext.uoaIdentity
        ? { grantedByUserId: actor.actor.actorId, teamId: actor.tenant.teamId!, userUoaSubject: targetSubject,
            grantedByUoaSubject: original.subject, originalOwnerGeneration: original.generationId,
            invalidatedAt: null } : {}
      await tx.executorHostSessionShare.upsert({
        where: { executorId_sessionId_userId: { ...input, userId } },
        create: { ...input, userId, ...provenance }, update: provenance,
      })
    } else {
      userId = change.removeUserId
      await tx.executorHostSessionShare.deleteMany({ where: { ...input, userId } })
    }
    await writeAuditEntryInTransaction(tx, {
      action: 'removeUserId' in change ? 'executor.session.share_revoked' : 'executor.session.shared',
      actorId: actor.actor.actorId, actorType: 'user', organizationId: actor.tenant.organizationId,
      metadata: { executorId: input.executorId, userId }, outcome: 'success',
      requestId: actor.actionContext.requestId, resourceId: input.sessionId, resourceType: 'executor_host_session',
    })
  })
}
