import type { ExecutorHostSession, Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  EXISTING_CODING_SESSION_OWNER_KEY, ExecutorCodingSessionSummarySchema, ExecutorSessionPendingSummarySchema,
  type ExecutorSessionPendingSummary,
} from '@nessie/schemas'

import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { executorHumanOrganizationRole, executorHumanSharingScope } from './executor-human-authority.js'
import { executorHumanAssignmentWhere } from './executor-private-assignment-authority.js'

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
  const userId = actor.actor.actorId
  const role = await executorHumanOrganizationRole(prisma, actor.tenant.organizationId, userId, actor)
  if (!role || (actor.actionContext.uoaIdentity && !await executorHumanSharingScope(prisma, actor))) {
    return { sessionId: { in: [] } }
  }
  return sessionGrantWhere(prisma, { ...actor.tenant, userId }, actor)
}

/**
 * Product grants only, for addressing an internal invalidation or owner alert.
 * This is NOT human admission. Realtime delivery must apply sessionAccessWhere
 * using the recipient connection's own current authority before disclosing it.
 */
export const sessionGrantWhere = async (
  prisma: Client, viewer: { userId: string; organizationId: string; teamId?: string | null },
  actor?: AuthorizedActionContext,
): Promise<Prisma.ExecutorHostSessionWhereInput> => {
  const userId = viewer.userId
  const team = await executorInSelectedTeamWhere(prisma, viewer)
  const organization = await prisma.organization.findUnique({ where: { id: viewer.organizationId },
    select: { externalOrgId: true } })
  if (!organization || (organization.externalOrgId !== null
    && (!organization.externalOrgId || organization.externalOrgId !== organization.externalOrgId.trim()))) {
    return { sessionId: { in: [] } }
  }
  // Internal recipients have no admission carrier. This stable reference lookup
  // shapes their product grant only; final disclosure still needs the recipient's admission.
  const reference = !actor && organization.externalOrgId !== null
    ? await prisma.user.findUnique({ where: { id: userId }, select: { uoaSub: true } }) : null
  const humanAssignment = actor ? executorHumanAssignmentWhere(userId, actor) : {
    principalKind: 'user' as const, userId, invalidatedAt: null, userUoaSubject: reference?.uoaSub ?? null,
    user: { uoaSub: reference?.uoaSub ?? null },
  }
  // A bound grant cannot follow a computer into another owner's custody or team.
  // Legacy grants with no provenance require explicit renewal, never a backfill
  // from today's owner/team. Local-only installations keep their original grants.
  const grants = organization.externalOrgId && viewer.teamId
    ? await prisma.executorHostSessionShare.findMany({
      where: { userId, teamId: viewer.teamId, grantedByUserId: { not: null },
        session: { executor: { organizationId: viewer.organizationId, AND: [team] } } },
      distinct: ['grantedByUserId'], select: { grantedByUserId: true },
    }) : []
  // Recheck the actual grant and owner in the final content query. A grant
  // removed or a computer reassigned after the preliminary lookup cannot leak.
  // Prisma prunes some empty compound filters; denial needs a scalar predicate.
  const boundShared: Prisma.ExecutorHostSessionWhereInput = grants.length === 0
    ? { sessionId: { in: [] } } : { OR: grants
    .map(grant => ({ executor: { pairingOwnerUserId: grant.grantedByUserId! },
      shares: { some: { userId, teamId: viewer.teamId!, grantedByUserId: grant.grantedByUserId! } } })) }
  const shared: Prisma.ExecutorHostSessionWhereInput = organization.externalOrgId
    ? boundShared : { shares: { some: { userId } } }
  return {
    executor: {
      AND: [team],
      organizationId: viewer.organizationId, removedAt: null, scopeKind: 'private',
      status: { not: 'revoked' },
    },
    OR: [
      { executor: { pairingOwnerUserId: userId, privateAssignments: {
        some: { ...humanAssignment, role: 'admin' },
      } } },
      { ownerKey: { not: EXISTING_CODING_SESSION_OWNER_KEY }, AND: [shared] },
    ],
  }
}

/** Every content, existence and realtime disclosure uses the same admission. */
export const canReadExecutorSession = async (
  prisma: Client, actor: AuthorizedActionContext, input: HostSessionId,
): Promise<boolean> => actor.actor.actorType === 'user' && await prisma.executorHostSession.count({
  where: { AND: [await sessionAccessWhere(prisma, actor), input] },
}) > 0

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
