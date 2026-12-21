import type { ExecutorHostSession, Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  EXISTING_CODING_SESSION_OWNER_KEY, ExecutorCodingSessionSummarySchema, ExecutorSessionPendingSummarySchema,
  ExecutorTranscriptSummarySchema,
  type ExecutorSessionPendingSummary,
} from '@nessie/schemas'

import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { executorHumanOrganizationRole, executorHumanSharingScope } from './executor-human-authority.js'
import { executorHumanAssignmentWhere } from './executor-private-assignment-authority.js'
import { boundOwnerSessionGrant, boundSharedSessionGrant } from './executor-private-session-grants.js'
import { executorPrivateSessionOwnerScope } from './executor-private-session-owner.js'

export type HostSessionId = { executorId: string; sessionId: string }
export const sessionNotFound = () => new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Session not found.')
type Client = PrismaClient | Prisma.TransactionClient

/** Session directories have no use for terminal frames, conversations or view authority. */
export const sessionSummarySelect = {
  ownerKey: true, sessionId: true, title: true, agent: true, root: true, status: true, reportedAt: true,
  turn: true, totalCostUsd: true, lastTurnEndedAt: true, transcriptSummary: true,
  pendingKind: true, pendingCount: true, pendingAnswerable: true, pendingSince: true,
} satisfies Prisma.ExecutorHostSessionSelect

type SummaryRow = Prisma.ExecutorHostSessionGetPayload<{ select: typeof sessionSummarySelect }>
const summarySchema = ExecutorCodingSessionSummarySchema.omit({
  ownerKey: true,
})

export const sessionSummary = (session: SummaryRow) => {
  const pending = sessionPending(session)
  return summarySchema.parse({
    ...(session.ownerKey === EXISTING_CODING_SESSION_OWNER_KEY ? { origin: 'external' } : {}),
    sessionId: session.sessionId, title: session.title, agent: session.agent, root: session.root,
    status: session.status, updatedAt: session.reportedAt.toISOString(),
    ...(session.turn === null ? {} : { turn: session.turn }),
    ...(session.totalCostUsd === null ? {} : { totalCostUsd: session.totalCostUsd }),
    ...(session.lastTurnEndedAt ? { lastTurnEndedAt: session.lastTurnEndedAt.toISOString() } : {}),
    ...(pending ? { pending } : {}),
    ...(session.transcriptSummary === null ? {}
      : ExecutorTranscriptSummarySchema.safeParse(session.transcriptSummary).data),
  })
}

/** The stored pending summary, or null when the session waits on nobody. */
export const sessionPending = (
  session: Pick<ExecutorHostSession, 'pendingKind' | 'pendingCount' | 'pendingAnswerable' | 'pendingSince'>,
): ExecutorSessionPendingSummary | null => {
  if (session.pendingKind === null) return null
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
  const [team, organization] = await Promise.all([
    executorInSelectedTeamWhere(prisma, viewer),
    prisma.organization.findUnique({ where: { id: viewer.organizationId }, select: { externalOrgId: true } }),
  ])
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
  const subject = actor?.actionContext.uoaIdentity?.subject ?? reference?.uoaSub ?? null
  const [shared, owner] = await Promise.all([
    organization.externalOrgId
      ? boundSharedSessionGrant(prisma, viewer, subject) : { shares: { some: { userId } } },
    organization.externalOrgId
      ? boundOwnerSessionGrant(prisma, viewer, subject, actor)
      : { executor: { pairingOwnerUserId: userId, pairingOwner: { uoaSub: null } } },
  ])
  return {
    // Original T3 mappings use the prospective/continuity catalog authority.
    // Pairing ownership and legacy native shares must never disclose them.
    t3Source: { is: null },
    // Prospective imports have their own canonical subject/scope predicate.
    // This marker is written with the first HostSession insert, before any source
    // mapping exists, so legacy pairing-owner and native-view paths cannot leak it.
    importGrantId: null,
    executor: {
      AND: [team],
      organizationId: viewer.organizationId, removedAt: null, scopeKind: 'private',
      status: { not: 'revoked' },
    },
    OR: [
      { AND: [owner, { executor: { privateAssignments: { some: { ...humanAssignment, role: 'admin' } } } }] },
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
  const owner = row ? await executorPrivateSessionOwnerScope(prisma, actor, input.executorId, 'read') : null
  const canInteract = Boolean(owner && await executorPrivateSessionOwnerScope(prisma, actor, input.executorId, 'control'))
  const canShare = Boolean(owner) && row?.ownerKey !== EXISTING_CODING_SESSION_OWNER_KEY
  if (!row || (ownerOnly && !canShare)) throw sessionNotFound()
  return { row, canShare, canInteract }
}
