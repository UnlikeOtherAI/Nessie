import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { parseAgentAuthMailboxes, type AgentAuthMailboxEntry } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

import { hasAnyMailAccessScope } from '../../mcp/scopes.js'
import { replayableUoaIdentity } from './agent-credential.js'
import { mintAuthorizationCode, type PendingTeam } from './authorization-decision.js'
import { stagedMailboxRows, type StagedMailboxSelection } from './mailbox-selection.js'

/**
 * One approval, several teams.
 *
 * A person approving ChatGPT or Claude may let it into more than the team they
 * are standing in. Each further team is recorded only from a session in that
 * team — the admin switches into it, the way the team picker does, and calls
 * `recordAuthorizationTeam` — because a team's UOA identity is proof captured
 * at a UOA login that bills that team and signs its model calls
 * (`LedgerAttribution.uoaIdentity`). Deriving team B's from team A's would be
 * a locally minted identity, which UOA ownership forbids.
 *
 * Only the person who pressed Allow can continue the approval, and only into
 * teams they chose then, so the automatic steps after each switch cannot be
 * driven by anybody else's link.
 */

const PendingTeamsSchema = z.array(z.object({ organizationRef: z.string(), teamRef: z.string() }))

export const pendingTeamsOf = (stored: unknown): PendingTeam[] => {
  const parsed = PendingTeamsSchema.safeParse(stored)
  return parsed.success ? parsed.data : []
}

export type AuthorizationTeamsProgress = {
  /** The approving team, by either id the team picker may know it by. */
  homeTeamRefs: string[]
  /** Whether `mail_read` was approved, so each further team offers its own mailbox picker. */
  mailRead: boolean
  /** Teams recorded so far, the approving team first. */
  recorded: { id: string; name: string }[]
  remaining: PendingTeam[]
}

const inProgressWhere = (input: { requestId?: string; userId: string }) => ({
  approvedByUserId: input.userId,
  approvedTeamId: { not: null },
  expiresAt: { gt: new Date() },
  grant: 'authorization_code' as const,
  ...(input.requestId ? { id: input.requestId } : {}),
  status: 'pending' as const,
})

export type StoredAuthorizationTeam = {
  teamId: string
  projectId: string
  uoaIdentity?: unknown
  createdAt: string
}

export const readAuthorizationTeams = (value: unknown): StoredAuthorizationTeam[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is StoredAuthorizationTeam =>
      Boolean(entry) && typeof entry === 'object'
      && typeof (entry as Record<string, unknown>).teamId === 'string'
      && typeof (entry as Record<string, unknown>).projectId === 'string')
    : []

/** Where an approval in progress stands, for the person who started it. */
export const authorizationTeamsProgress = async (
  prisma: PrismaClient,
  input: { requestId: string; userId: string },
): Promise<AuthorizationTeamsProgress | null> => {
  const request = await prisma.agentAuthorizationRequest.findFirst({
    select: {
      allTeams: true,
      approvedScopes: true,
      approvedTeamId: true,
      approvedUoaIdentity: true,
      pendingTeams: true,
      teams: true,
    },
    where: inProgressWhere(input),
  })
  if (!request?.approvedTeamId) return null
  const teams = readAuthorizationTeams(request.teams)
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
  const ids = [request.approvedTeamId, ...teams.map(({ teamId }) => teamId)]
  const names = new Map((await prisma.team.findMany({
    select: { id: true, name: true },
    where: { id: { in: ids } },
  })).map((team) => [team.id, team.name]))
  const homeUoaTeam = replayableUoaIdentity(request.approvedUoaIdentity)?.teamId
  return {
    homeTeamRefs: [request.approvedTeamId, ...(homeUoaTeam ? [homeUoaTeam] : [])],
    mailRead: hasAnyMailAccessScope(request.approvedScopes),
    recorded: ids.map((id) => ({ id, name: names.get(id) ?? '' })),
    // Older clients queued every team for mailbox review on account-wide approvals.
    // Finish with the mailbox selections already recorded.
    remaining: request.allTeams ? [] : pendingTeamsOf(request.pendingTeams),
  }
}

/**
 * The approval this person left part-way, if any: a team switch remounts the
 * admin, and this is how the consent screen finds its way back. Only within
 * the request's own ten minutes, so an abandoned one is not offered later.
 */
export const authorizationInProgress = async (
  prisma: PrismaClient,
  userId: string,
): Promise<string | null> => {
  const request = await prisma.agentAuthorizationRequest.findFirst({
    orderBy: { approvedAt: 'desc' },
    select: { id: true },
    where: inProgressWhere({ userId }),
  })
  return request?.id ?? null
}

export type RecordTeamOutcome =
  | { kind: 'recorded'; remaining: PendingTeam[] }
  | { kind: 'not_chosen' }
  | { kind: 'not_pending' }

/**
 * Record the caller's current team on the approval they started.
 *
 * The team must be one they chose when they pressed Allow; it is matched by
 * either id the picker may have shown — the local team, or its UOA team for an
 * UnlikeOtherAI session. The row lock keeps two tabs from recording the same
 * team twice or racing the finish.
 */
export const recordAuthorizationTeam = async (
  prisma: PrismaClient,
  input: {
    actorContext: AuthorizedActionContext
    /**
     * Mailboxes verified from this session in this team, staged with the
     * team's own record. A skipped team stages none.
     */
    mailboxes?: readonly StagedMailboxSelection[]
    requestId: string
  },
): Promise<RecordTeamOutcome> => {
  const { actorContext } = input
  const teamId = actorContext.tenant.teamId
  const projectId = actorContext.tenant.projectId
  if (!teamId || !projectId) return { kind: 'not_chosen' }
  const refs = new Set([teamId, actorContext.actionContext.uoaIdentity?.teamId].filter(Boolean))

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM agent_authorization_requests WHERE id = ${input.requestId}::uuid FOR UPDATE
    `)
    const request = await tx.agentAuthorizationRequest.findFirst({
      select: { approvedScopes: true, approvedTeamId: true, mailboxes: true, pendingTeams: true, teams: true },
      where: {
        approvedByUserId: actorContext.actor.actorId,
        expiresAt: { gt: new Date() },
        grant: 'authorization_code',
        id: input.requestId,
        status: 'pending',
      },
    })
    if (!request) return { kind: 'not_pending' as const }
    const pending = pendingTeamsOf(request.pendingTeams)
    const match = pending.find((team) => team.organizationRef ===
      (actorContext.actionContext.uoaIdentity?.organizationId ?? actorContext.tenant.organizationId)
      && refs.has(team.teamRef))
    if (!match || request.approvedTeamId === teamId) return { kind: 'not_chosen' as const }

    const remaining = pending.filter((team) => team !== match)
    const existingTeams = readAuthorizationTeams(request.teams)
    const nextTeams = existingTeams.some((entry) => entry.teamId === teamId)
      ? existingTeams
      : [
          ...existingTeams,
          {
            teamId,
            projectId,
            ...(actorContext.actionContext.uoaIdentity
              ? { uoaIdentity: actorContext.actionContext.uoaIdentity }
              : {}),
            createdAt: new Date().toISOString(),
          },
        ]
    const mailboxes = hasAnyMailAccessScope(request.approvedScopes)
      ? (input.mailboxes ?? []).filter((mailbox) => mailbox.teamId === teamId)
      : []
    const existingMailboxes = parseAgentAuthMailboxes(request.mailboxes)
    const seenMailboxKeys = new Set(
      existingMailboxes.map((m) => `${m.teamId}:${m.mailboxConnectionId ?? ''}:${m.commsConnectionId ?? ''}`),
    )
    const nextMailboxes: AgentAuthMailboxEntry[] = [...existingMailboxes]
    if (mailboxes.length > 0) {
      const nowIso = new Date().toISOString()
      for (const row of stagedMailboxRows(input.requestId, mailboxes)) {
        const key = `${row.teamId}:${row.mailboxConnectionId ?? ''}:${row.commsConnectionId ?? ''}`
        if (seenMailboxKeys.has(key)) continue
        seenMailboxKeys.add(key)
        nextMailboxes.push({
          id: randomUUID(),
          teamId: row.teamId,
          source: row.source,
          mailboxConnectionId: row.mailboxConnectionId ?? null,
          commsConnectionId: row.commsConnectionId ?? null,
          ownerUserId: row.ownerUserId ?? null,
          sourceRevision: row.sourceRevision,
          providerAccountId: row.providerAccountId ?? null,
          createdAt: nowIso,
        })
      }
    }
    await tx.agentAuthorizationRequest.update({
      data: {
        pendingTeams: remaining as never,
        teams: nextTeams as never,
        ...(mailboxes.length > 0 ? { mailboxes: nextMailboxes as never } : {}),
      },
      where: { id: input.requestId },
    })
    return { kind: 'recorded' as const, remaining }
  })
}

/**
 * Drop one chosen team the person could not open — UnlikeOtherAI wanted a
 * fresh sign-in for it, or it is gone — and carry on with the rest.
 */
export const skipAuthorizationTeam = async (
  prisma: PrismaClient,
  input: { requestId: string; teamRef: string; userId: string },
): Promise<PendingTeam[] | null> => prisma.$transaction(async (tx) => {
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM agent_authorization_requests WHERE id = ${input.requestId}::uuid FOR UPDATE
  `)
  const request = await tx.agentAuthorizationRequest.findFirst({
    select: { pendingTeams: true },
    where: inProgressWhere(input),
  })
  if (!request) return null
  const remaining = pendingTeamsOf(request.pendingTeams).filter((team) => team.teamRef !== input.teamRef)
  await tx.agentAuthorizationRequest.update({
    data: { pendingTeams: remaining as never },
    where: { id: input.requestId },
  })
  return remaining
})

/** The person stopped part-way: the program is told no, and nothing is minted. */
export const cancelAgentAuthorization = async (
  prisma: PrismaClient,
  input: { requestId: string; userId: string },
): Promise<boolean> => {
  const cancelled = await prisma.agentAuthorizationRequest.updateMany({
    data: { pendingTeams: Prisma.DbNull, status: 'denied' },
    where: inProgressWhere(input),
  })
  return cancelled.count === 1
}

/**
 * Complete the approval with the teams recorded so far, and mint the code
 * the program exchanges. Teams still pending are dropped — the person chose to
 * finish without them.
 */
export const finishAgentAuthorization = async (
  prisma: PrismaClient,
  input: { requestId: string; userId: string },
): Promise<{ code: string } | null> => {
  const minted = mintAuthorizationCode()
  const finished = await prisma.agentAuthorizationRequest.updateMany({
    data: { ...minted.data, pendingTeams: Prisma.DbNull, status: 'approved' },
    where: inProgressWhere(input),
  })
  return finished.count === 1 ? { code: minted.code } : null
}
