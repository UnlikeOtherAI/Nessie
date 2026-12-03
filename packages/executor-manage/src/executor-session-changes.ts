import type { Prisma, PrismaClient } from '@prisma/client'
import type { PgRealtimeTransport } from '@nessie/runtime'
import {
  EXECUTOR_CODING_SESSION_OPEN_STATUSES, EXISTING_CODING_SESSION_OWNER_KEY,
  ExecutorSessionChangedSchema, parseOrganizationId, parseTeamId, parseUserId,
  type ExecutorCodingSessionStatus, type ExecutorSessionPendingSummary, type WsScope,
} from '@nessie/schemas'

import { sessionPending, sessionGrantWhere } from './executor-session-access.js'

type Tx = Prisma.TransactionClient

const SNAPSHOT = {
  sessionId: true, ownerKey: true, status: true, reportedAt: true, turn: true, lastTurnEndedAt: true,
  pendingKind: true, pendingCount: true, pendingAnswerable: true, pendingSince: true,
} as const satisfies Prisma.ExecutorHostSessionSelect

type Snapshot = Prisma.ExecutorHostSessionGetPayload<{ select: typeof SNAPSHOT }>
export type ExecutorSessionSnapshots = Map<string, Snapshot>

/**
 * One session the intake moved: what it was before this report (null for a
 * session first seen now) and what it is after. Content never travels here,
 * only the summary the list already shows.
 */
export type ExecutorSessionTransition = {
  executorId: string
  sessionId: string
  ownerKey: string
  before: { status: string; pending: ExecutorSessionPendingSummary | null; turn: number | null;
    lastTurnEndedAt: Date | null } | null
  status: ExecutorCodingSessionStatus
  pending: ExecutorSessionPendingSummary | null
  turn: number | null
  lastTurnEndedAt: Date | null
  updatedAt: string
  transcriptCursor?: number
  transcriptOnly?: true
}

/**
 * The rows a report can move: those it names, and every open one the
 * inventory sweep may close. Read inside the intake transaction, under the
 * executor's connection lock, so two reports of one executor never interleave.
 */
export const snapshotExecutorSessions = async (
  tx: Tx, executorId: string, sessionIds: readonly string[],
): Promise<ExecutorSessionSnapshots> => new Map((await tx.executorHostSession.findMany({
  where: { executorId, OR: [
    { sessionId: { in: [...sessionIds] } },
    { status: { in: [...EXECUTOR_CODING_SESSION_OPEN_STATUSES] } },
    { pendingKind: { not: null } },
  ] },
  select: SNAPSHOT,
})).map((row) => [row.sessionId, row]))

const pendingKey = (pending: ExecutorSessionPendingSummary | null): string =>
  pending ? `${pending.kind}:${pending.count}:${pending.answerable}:${pending.since}` : ''

/**
 * Every session whose report moved it, compared after the intake's writes.
 * `changed` is what a watcher sees (status or pending summary); `moved` adds
 * a turn that began and ended between two reports, which only an alert reads.
 */
export const diffExecutorSessions = async (
  tx: Tx, executorId: string, before: ExecutorSessionSnapshots, reportedIds: readonly string[],
): Promise<{ changed: ExecutorSessionTransition[]; moved: ExecutorSessionTransition[] }> => {
  const ids = [...new Set([...before.keys(), ...reportedIds])]
  const after = ids.length === 0 ? [] : await tx.executorHostSession.findMany({
    where: { executorId, sessionId: { in: ids } }, select: SNAPSHOT,
  })
  const changed: ExecutorSessionTransition[] = []
  const moved: ExecutorSessionTransition[] = []
  for (const row of after) {
    const prior = before.get(row.sessionId)
    const pending = sessionPending(row)
    const priorPending = prior ? sessionPending(prior) : null
    const transition: ExecutorSessionTransition = {
      executorId, sessionId: row.sessionId, ownerKey: row.ownerKey,
      before: prior ? { status: prior.status, pending: priorPending, turn: prior.turn,
        lastTurnEndedAt: prior.lastTurnEndedAt } : null,
      status: row.status as ExecutorCodingSessionStatus, pending, turn: row.turn,
      lastTurnEndedAt: row.lastTurnEndedAt, updatedAt: row.reportedAt.toISOString(),
    }
    const visible = !prior || prior.status !== row.status || pendingKey(priorPending) !== pendingKey(pending)
    if (visible) changed.push(transition)
    if (visible || prior?.turn !== row.turn
      || prior?.lastTurnEndedAt?.getTime() !== row.lastTurnEndedAt?.getTime()) moved.push(transition)
  }
  return { changed, moved }
}

type Client = PrismaClient | Prisma.TransactionClient

/**
 * The local teams a computer is visible in: the one its pairing fixed (by its
 * local id or its UOA team id), or for an older connection its sharing team
 * or project's team — the same references `executorInSelectedTeamWhere` reads.
 * Each is still checked by `sessionGrantWhere` before anyone is addressed.
 */
export const executorCandidateTeamIds = async (
  prisma: Client,
  executor: { organizationId: string; pairingTeamId: string | null; projectId: string | null;
    project: { teamId: string | null } | null; teamAccess: { teamId: string } | null },
): Promise<string[]> => {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
  const references: Prisma.TeamWhereInput[] = executor.pairingTeamId
    ? [{ externalTeamId: executor.pairingTeamId },
        ...(uuid.test(executor.pairingTeamId) ? [{ id: executor.pairingTeamId }] : [])]
    : [...(executor.teamAccess ? [{ id: executor.teamAccess.teamId }] : []),
        ...(executor.project?.teamId ? [{ id: executor.project.teamId }] : []),
        ...(executor.projectId ? [{ projectId: executor.projectId }] : [])]
  if (references.length === 0) return []
  const teams = await prisma.team.findMany({
    where: { systemManaged: false, project: { organizationId: executor.organizationId }, OR: references },
    select: { id: true },
  })
  return teams.map((team) => team.id)
}

/**
 * Internal routing candidates, restricted to this session's product grants.
 * A machine report holds no recipient's human proof. The receiving replica
 * must re-admit each connection with canReadExecutorSession before delivery;
 * these stable ids never assert UOA membership or permit disclosure themselves.
 */
export const executorSessionAudience = async (
  prisma: Client, executorId: string, sessionId: string,
): Promise<{ organizationId: string; ownerUserId: string; watchers: Array<{ userId: string; teamId: string }> }
  | null> => {
  const session = await prisma.executorHostSession.findUnique({
    where: { executorId_sessionId: { executorId, sessionId } },
    select: {
      ownerKey: true, shares: { select: { userId: true } },
      executor: { select: { organizationId: true, pairingOwnerUserId: true, pairingTeamId: true, projectId: true,
        project: { select: { teamId: true } }, teamAccess: { select: { teamId: true } } } },
    },
  })
  if (!session) return null
  const { executor } = session
  const people = [...new Set([executor.pairingOwnerUserId,
    ...(session.ownerKey === EXISTING_CODING_SESSION_OWNER_KEY ? [] : session.shares.map((share) => share.userId))])]
  const watchers: Array<{ userId: string; teamId: string }> = []
  for (const teamId of await executorCandidateTeamIds(prisma, executor)) {
    for (const userId of people) {
      const where = await sessionGrantWhere(prisma, { userId, organizationId: executor.organizationId, teamId })
      if (await prisma.executorHostSession.count({ where: { AND: [where, { executorId, sessionId }] } })) {
        watchers.push({ userId, teamId })
      }
    }
  }
  return { organizationId: executor.organizationId, ownerUserId: executor.pairingOwnerUserId, watchers }
}

// Well under the NOTIFY cap however long the ids: one scope is about 160 bytes.
const SCOPES_PER_PUBLISH = 20

/**
 * `executor.session.changed` to each person who may watch the session, on
 * their own user scope in the team they would watch it from. User scopes are
 * delivered live (never replayed): a page that reconnects reads the list again.
 * It carries no content, so a previous build that does not know the event
 * delivers it to the same addressed sockets, whose clients drop it unparsed.
 */
export const publishExecutorSessionChanges = async (
  prisma: PrismaClient,
  transport: Pick<PgRealtimeTransport, 'publishWs'>,
  changes: readonly ExecutorSessionTransition[],
): Promise<void> => {
  for (const change of changes) {
    const audience = await executorSessionAudience(prisma, change.executorId, change.sessionId)
    if (!audience || audience.watchers.length === 0) continue
    const data = ExecutorSessionChangedSchema.parse({
      executorId: change.executorId, sessionId: change.sessionId, status: change.status,
      pending: change.pending, updatedAt: change.updatedAt,
      ...(change.transcriptCursor === undefined ? {} : { transcriptCursor: change.transcriptCursor }),
      ...(change.transcriptOnly ? { transcriptOnly: true } : {}),
    })
    const scopes: WsScope[] = audience.watchers.map((watcher) => ({
      kind: 'executor_session', organizationId: parseOrganizationId(audience.organizationId),
      userId: parseUserId(watcher.userId), teamId: parseTeamId(watcher.teamId),
    }))
    for (let start = 0; start < scopes.length; start += SCOPES_PER_PUBLISH) {
      await transport.publishWs(scopes.slice(start, start + SCOPES_PER_PUBLISH),
        { event: 'executor.session.changed', data })
    }
  }
}
