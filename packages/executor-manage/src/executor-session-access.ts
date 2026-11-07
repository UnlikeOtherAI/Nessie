import type { ExecutorHostSession, Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  EXISTING_CODING_SESSION_OWNER_KEY, ExecutorCodingSessionSummarySchema, ExecutorSessionPendingSummarySchema,
  type ExecutorSessionPendingSummary,
} from '@nessie/schemas'

import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'

export type HostSessionId = { executorId: string; sessionId: string }
export const sessionNotFound = () => new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Session not found.')
type Client = PrismaClient | Prisma.TransactionClient

export const sessionSummary = (session: ExecutorHostSession) => ExecutorCodingSessionSummarySchema.omit({
  ownerKey: true,
}).parse({
  ...(session.ownerKey === EXISTING_CODING_SESSION_OWNER_KEY ? { origin: 'external' } : {}),
  sessionId: session.sessionId, title: session.title, agent: session.agent, root: session.root,
  status: session.status, updatedAt: session.reportedAt.toISOString(),
  ...(session.turn === null ? {} : { turn: session.turn }),
  ...(session.totalCostUsd === null ? {} : { totalCostUsd: session.totalCostUsd }),
  ...(session.lastTurnEndedAt ? { lastTurnEndedAt: session.lastTurnEndedAt.toISOString() } : {}),
  ...(sessionPending(session) ? { pending: sessionPending(session) } : {}),
})

/** The stored pending summary, or null when the session waits on nobody. */
export const sessionPending = (
  session: Pick<ExecutorHostSession, 'pendingKind' | 'pendingCount' | 'pendingAnswerable' | 'pendingSince'>,
): ExecutorSessionPendingSummary | null => {
  const parsed = ExecutorSessionPendingSummarySchema.safeParse({
    kind: session.pendingKind, count: session.pendingCount,
    answerable: session.pendingAnswerable, since: session.pendingSince?.toISOString(),
  })
  return parsed.success ? parsed.data : null
}

/** Sharing is a terminal-output grant, never an executor assignment or control grant. */
export const sessionAccessWhere = async (
  prisma: Client, actor: AuthorizedActionContext,
): Promise<Prisma.ExecutorHostSessionWhereInput> => {
  if (actor.actor.actorType !== 'user') throw sessionNotFound()
  return sessionWatcherWhere(prisma, {
    userId: actor.actor.actorId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
  })
}

/**
 * Who may watch a session, as one person standing in one team: the predicate
 * `GET /api/executor-sessions` and every session read apply, also used to
 * address a session's realtime change to exactly that audience.
 */
export const sessionWatcherWhere = async (
  prisma: Client, viewer: { userId: string; organizationId: string; teamId?: string | null },
): Promise<Prisma.ExecutorHostSessionWhereInput> => {
  const userId = viewer.userId
  return {
    executor: {
      AND: [await executorInSelectedTeamWhere(prisma, viewer)],
      organizationId: viewer.organizationId, removedAt: null, scopeKind: 'private',
      status: { not: 'revoked' },
      organization: { members: { some: { userId, deactivatedAt: null } } },
    },
    OR: [
      { executor: { pairingOwnerUserId: userId, privateAssignments: {
        some: { principalKind: 'user', userId, role: 'admin' },
      } } },
      { ownerKey: { not: EXISTING_CODING_SESSION_OWNER_KEY }, shares: { some: { userId } } },
    ],
  }
}

export const requireHostSession = async (
  prisma: Client, actor: AuthorizedActionContext, input: HostSessionId, ownerOnly = false,
) => {
  const row = await prisma.executorHostSession.findFirst({
    where: { AND: [await sessionAccessWhere(prisma, actor), input] },
    include: { executor: { select: { pairingOwnerUserId: true, status: true, label: true, lastSeenAt: true } } },
  })
  const canShare = row?.executor.pairingOwnerUserId === actor.actor.actorId
    && row.ownerKey !== EXISTING_CODING_SESSION_OWNER_KEY
  if (!row || (ownerOnly && !canShare)) throw sessionNotFound()
  return { row, canShare }
}

