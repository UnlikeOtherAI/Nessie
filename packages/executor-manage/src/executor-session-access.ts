import type { ExecutorHostSession, Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import {
  EXISTING_CODING_SESSION_OWNER_KEY, ExecutorCodingSessionSummarySchema, ExecutorSessionPendingSummarySchema,
  type ExecutorSessionPendingSummary,
} from '@nessie/schemas'

import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { executorHumanOrganizationRole } from './executor-human-authority.js'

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
    actorContext: actor,
  })
}

/**
 * Who may watch a session, as one person standing in one team: the predicate
 * `GET /api/executor-sessions` and every session read apply, also used to
 * address a session's realtime change to exactly that audience.
 */
export const sessionWatcherWhere = async (
  prisma: Client, viewer: SessionViewer,
): Promise<Prisma.ExecutorHostSessionWhereInput> => {
  const actor = viewer.actorContext
  if (!viewer.teamId || (actor && (actor.actor.actorType !== 'user' || actor.actor.actorId !== viewer.userId
    || actor.tenant.organizationId !== viewer.organizationId || actor.tenant.teamId !== viewer.teamId))) {
    return { sessionId: { in: [] } }
  }
  if (!await executorHumanOrganizationRole(prisma, viewer.organizationId, viewer.userId, actor)) {
    return { sessionId: { in: [] } }
  }
  if (actor?.actionContext.uoaIdentity) {
    const decision = await consumeActorHumanAuthority(prisma, actor)
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || !decision.entitlements.teamIds.includes(viewer.teamId)) return { sessionId: { in: [] } }
  } else if (!await prisma.teamMember.count({ where: { teamId: viewer.teamId, userId: viewer.userId,
    team: { project: { organizationId: viewer.organizationId } } } })) return { sessionId: { in: [] } }
  return sessionCandidateWhere(prisma, viewer)
}

export type SessionViewer = {
  userId: string; organizationId: string; teamId?: string | null; actorContext?: AuthorizedActionContext
}

/** Product routing candidates only. Delivery must separately admit the original human connection. */
export const sessionCandidateWhere = async (
  prisma: Client, viewer: Omit<SessionViewer, 'actorContext'>,
): Promise<Prisma.ExecutorHostSessionWhereInput> => {
  const userId = viewer.userId
  return {
    executor: {
      AND: [await executorInSelectedTeamWhere(prisma, viewer)],
      organizationId: viewer.organizationId, removedAt: null, scopeKind: 'private',
      status: { not: 'revoked' },
    },
    OR: [
      { executor: { pairingOwnerUserId: userId, privateAssignments: {
        some: { principalKind: 'user', userId, role: 'admin' },
      } } },
      { ownerKey: { not: EXISTING_CODING_SESSION_OWNER_KEY }, shares: { some: { userId } } },
    ],
  }
}

/** The same admission as REST, applied to the recipient's original connection custody. */
export const canReadExecutorHostSession = async (
  prisma: Client, input: SessionViewer & HostSessionId,
): Promise<boolean> => (await prisma.executorHostSession.count({
  where: { AND: [await sessionWatcherWhere(prisma, input), {
    executorId: input.executorId, sessionId: input.sessionId,
  }] },
})) > 0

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

