import type { ExecutorHostSession, Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { EXISTING_CODING_SESSION_OWNER_KEY, ExecutorCodingSessionSummarySchema } from '@nessie/schemas'

import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import {
  executorHasLiveTeamEntitlement, prepareExecutorAuthorizationRead, type ExecutorAuthorizationRead,
} from './executor-access.js'

export type HostSessionId = { executorId: string; sessionId: string }
export const sessionNotFound = () => new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Session not found.')
type Client = PrismaClient | Prisma.TransactionClient

export const sessionSummary = (session: ExecutorHostSession) => ExecutorCodingSessionSummarySchema.omit({
  ownerKey: true,
}).parse({
  ...(session.ownerKey === EXISTING_CODING_SESSION_OWNER_KEY ? { origin: 'external' } : {}),
  sessionId: session.sessionId, title: session.title, agent: session.agent, root: session.root,
  status: session.status, updatedAt: session.reportedAt.toISOString(),
})

/** Sharing is a terminal-output grant, never an executor assignment or control grant. */
export const sessionAccessWhere = async (
  prisma: Client, actor: AuthorizedActionContext, preparedRead?: ExecutorAuthorizationRead,
): Promise<Prisma.ExecutorHostSessionWhereInput> => {
  if (actor.actor.actorType !== 'user') return { executorId: { in: [] } }
  const userId = actor.actor.actorId
  const teamId = actor.tenant.teamId
  const isTransaction = !('$transaction' in prisma)
  const authorizationRead = preparedRead !== undefined ? preparedRead
    : isTransaction ? null : await prepareExecutorAuthorizationRead(prisma, actor)
  if (!teamId || !await executorHasLiveTeamEntitlement(prisma, {
    organizationId: actor.tenant.organizationId, teamId, userId,
    uoaIdentity: actor.actionContext.uoaIdentity,
  }, authorizationRead)) return { executorId: { in: [] } }
  return {
    executor: {
      AND: [await executorInSelectedTeamWhere(prisma, actor.tenant)],
      organizationId: actor.tenant.organizationId, removedAt: null, scopeKind: 'private',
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

export const requireHostSession = async (
  prisma: Client, actor: AuthorizedActionContext, input: HostSessionId, ownerOnly = false,
  preparedRead?: ExecutorAuthorizationRead,
) => {
  const row = await prisma.executorHostSession.findFirst({
    where: { AND: [await sessionAccessWhere(prisma, actor, preparedRead), input] },
    include: { executor: { select: { pairingOwnerUserId: true, status: true, label: true, lastSeenAt: true } } },
  })
  const canShare = row?.executor.pairingOwnerUserId === actor.actor.actorId
    && row.ownerKey !== EXISTING_CODING_SESSION_OWNER_KEY
  if (!row || (ownerOnly && !canShare)) throw sessionNotFound()
  return { row, canShare }
}

