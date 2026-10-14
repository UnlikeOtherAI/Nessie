import { NO_SELECTED_TEAM_ID } from '@nessie/db'
import type { Prisma, PrismaClient, UserPresenceManualState } from '@prisma/client'

import { resolveActiveStatus, type StatusWithRelations } from './user-statuses.js'

// A presence row is considered live while its `lastSeenAt` heartbeat is recent.
// Clients heartbeat every ~25s, so two missed beats fall through to offline.
const OFFLINE_AFTER_MS = 70_000

// No genuine user activity (input / foreground) within this window flips an
// otherwise-connected user to "away".
const AWAY_AFTER_MS = 5 * 60_000

export type PresenceState = 'online' | 'away' | 'offline'

// One user's live state for the org presence map. `statusEmoji`/`statusLabel`
// surface the user's active custom status so avatars can badge it everywhere.
export type OrgPresenceEntry = {
  userId: string
  state: PresenceState
  manualState: UserPresenceManualState | null
  statusId: string | null
  statusEmoji: string | null
  statusLabel: string | null
  /** When `state` began (ISO), for "Online since 9:12"; null when no write has recorded it yet. */
  since: string | null
}

type PresencePrisma = Pick<PrismaClient, 'userTeamPresence'>
type PresenceWhere = Prisma.UserTeamPresenceWhereInput

// The rows a write moves into another state, as filters over the row as it
// stands. A stale heartbeat was offline; no recent activity and no manual
// status was idle (away). Both mirror `resolvePresenceState` exactly.
const wasOffline = (now: Date): PresenceWhere => ({
  lastSeenAt: { lt: new Date(now.getTime() - OFFLINE_AFTER_MS) },
})
const wasIdle = (now: Date): PresenceWhere => ({
  manualState: null,
  OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: new Date(now.getTime() - AWAY_AFTER_MS) } }],
})

/**
 * One presence write that keeps `stateSince` true. The common write changes
 * no state and is one statement: it updates only a row `changes` does not
 * match. Otherwise (the row is absent, or this write moves the person into
 * another state) a second statement writes it with the state starting now.
 * Two replicas writing the same person at once can only disagree by the gap
 * between them, so no lock is taken.
 */
const writePresence = async (
  prisma: PresencePrisma,
  input: {
    userId: string
    teamId: string
    now: Date
    changes: PresenceWhere
    data: Prisma.UserTeamPresenceUncheckedUpdateManyInput
    /** The row to create when there is none; without it an absent row stays absent. */
    create?: Omit<Prisma.UserTeamPresenceUncheckedCreateInput, 'teamId'>
  },
): Promise<void> => {
  const { userId, teamId, now, changes, data, create } = input
  const kept = await prisma.userTeamPresence.updateMany({ where: { userId, teamId, NOT: changes }, data })
  if (kept.count > 0) return
  if (!create) {
    await prisma.userTeamPresence.updateMany({ where: { userId, teamId }, data: { ...data, stateSince: now } })
    return
  }
  await prisma.userTeamPresence.upsert({
    where: { userId_teamId: { userId, teamId } },
    create: { ...create, teamId, stateSince: now },
    update: { ...data, stateSince: now },
  })
}

// Opening a stream is a heartbeat, not a counter bump. There is deliberately
// no matching `markDisconnected`: a per-process connection count is leaked
// forever by any hard kill, while a closed stream stops heartbeating and the
// row ages out of `OFFLINE_AFTER_MS` on its own (audit 2.4).
export const markConnected = async (
  prisma: PresencePrisma,
  userId: string,
  organizationId: string,
  teamId = NO_SELECTED_TEAM_ID,
): Promise<void> => {
  const now = new Date()
  await writePresence(prisma, {
    userId,
    teamId,
    now,
    changes: wasOffline(now),
    data: { organizationId, lastSeenAt: now },
    create: { userId, organizationId, lastSeenAt: now },
  })
}

export const touch = async (
  prisma: PresencePrisma,
  userId: string,
  teamId = NO_SELECTED_TEAM_ID,
): Promise<void> => {
  const now = new Date()
  await writePresence(prisma, { userId, teamId, now, changes: wasOffline(now), data: { lastSeenAt: now } })
}

// Periodic client heartbeat: `lastSeenAt` always refreshes (liveness, drives
// online/offline), `lastActiveAt` only when the client reports genuine activity
// (drives online/away). Independent of the SSE stream so presence works even
// with notifications disabled.
export const recordHeartbeat = async (
  prisma: PresencePrisma,
  userId: string,
  organizationId: string,
  active: boolean,
  teamId = NO_SELECTED_TEAM_ID,
): Promise<void> => {
  const now = new Date()
  await writePresence(prisma, {
    userId,
    teamId,
    now,
    // Activity after idling is the one change a heartbeat makes besides
    // coming back online; a manual status holds the state whatever it reports.
    changes: active ? { OR: [wasOffline(now), wasIdle(now)] } : wasOffline(now),
    data: { organizationId, lastSeenAt: now, ...(active ? { lastActiveAt: now } : {}) },
    create: { userId, organizationId, lastSeenAt: now, lastActiveAt: active ? now : null },
  })
}

// Manual override: `active`/`away` force the state regardless of detected
// activity (offline still wins when the heartbeat goes stale); `null` reverts
// to automatic detection. A status the person sets starts its own "since".
export const setManualState = async (
  prisma: PresencePrisma,
  userId: string,
  organizationId: string,
  state: UserPresenceManualState | null,
  teamId = NO_SELECTED_TEAM_ID,
): Promise<void> => {
  const now = new Date()
  const otherStatus: PresenceWhere = state === null
    ? { manualState: { not: null } }
    : { OR: [{ manualState: null }, { manualState: { not: state } }] }
  await writePresence(prisma, {
    userId,
    teamId,
    now,
    changes: { OR: [wasOffline(now), otherStatus] },
    data: { organizationId, lastSeenAt: now, manualState: state },
    create: { userId, organizationId, lastSeenAt: now, lastActiveAt: now, manualState: state },
  })
}

type PresenceRowLike = {
  lastSeenAt: Date
  lastActiveAt: Date | null
  manualState: UserPresenceManualState | null
  stateSince?: Date | null
}

// Pure state resolution: offline if the heartbeat is stale; else a manual
// override wins; else automatic online/away from `lastActiveAt`.
export const resolvePresenceState = (
  row: PresenceRowLike,
  now = Date.now(),
): PresenceState => {
  if (now - row.lastSeenAt.getTime() > OFFLINE_AFTER_MS) {
    return 'offline'
  }
  if (row.manualState === 'away') {
    return 'away'
  }
  if (row.manualState === 'active') {
    return 'online'
  }
  if (row.lastActiveAt && now - row.lastActiveAt.getTime() <= AWAY_AFTER_MS) {
    return 'online'
  }
  return 'away'
}

/**
 * When `state` began. Offline is when the person was last seen. Idling into
 * away is written by nobody: it happened when their last activity aged out,
 * unless a later write started the state. Every other state began at the
 * write that recorded `stateSince`; a row no write has stamped yet answers
 * null rather than a guess.
 */
export const resolvePresenceSince = (row: PresenceRowLike, state: PresenceState): Date | null => {
  if (state === 'offline') return row.lastSeenAt
  const recorded = row.stateSince ?? null
  if (!recorded) return null
  if (state === 'away' && row.manualState === null && row.lastActiveAt) {
    const idledAt = new Date(row.lastActiveAt.getTime() + AWAY_AFTER_MS)
    return idledAt > recorded ? idledAt : recorded
  }
  return recorded
}

const buildEntry = (
  userId: string,
  row: PresenceRowLike | null,
  status: ReturnType<typeof resolveActiveStatus>,
  now = Date.now(),
): OrgPresenceEntry => {
  const state = row ? resolvePresenceState(row, now) : 'offline'
  return {
    userId,
    state,
    manualState: row?.manualState ?? null,
    statusId: status?.id ?? null,
    statusEmoji: status?.emoji ?? null,
    statusLabel: status?.label ?? null,
    since: row ? resolvePresenceSince(row, state)?.toISOString() ?? null : null,
  }
}

// Live state + active custom status for every user in the org who is either
// currently present or advertising a status. Users absent from the result are
// implicitly offline with no status.
export const listOrganizationPresence = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId = NO_SELECTED_TEAM_ID,
  allowedUserIds?: string[],
): Promise<OrgPresenceEntry[]> => {
  const now = Date.now()
  const [rows, statuses] = await Promise.all([
    prisma.userTeamPresence.findMany({ where: { organizationId, teamId,
      ...(allowedUserIds ? { userId: { in: allowedUserIds } } : {}) } }),
    prisma.userStatus.findMany({
      where: {
        organizationId,
        teamId,
        ...(allowedUserIds ? { userId: { in: allowedUserIds } } : {}),
        OR: [{ isActive: true }, { schedules: { some: { enabled: true } } }],
      },
      include: { schedules: true, rules: true },
    }),
  ])

  const statusesByUser = new Map<string, StatusWithRelations[]>()
  for (const status of statuses) {
    const list = statusesByUser.get(status.userId) ?? []
    list.push(status)
    statusesByUser.set(status.userId, list)
  }

  const activeStatusByUser = new Map<string, ReturnType<typeof resolveActiveStatus>>()
  for (const [uid, list] of statusesByUser) {
    const active = resolveActiveStatus(list, new Date(now))
    if (active) {
      activeStatusByUser.set(uid, active)
    }
  }

  const rowByUser = new Map(rows.map((row) => [row.userId, row]))
  const userIds = new Set<string>([...rowByUser.keys(), ...activeStatusByUser.keys()])

  return [...userIds].map((uid) =>
    buildEntry(uid, rowByUser.get(uid) ?? null, activeStatusByUser.get(uid) ?? null, now),
  )
}

// A single user's entry (used to echo the caller's state after a change).
export const getPresenceEntry = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  teamId = NO_SELECTED_TEAM_ID,
): Promise<OrgPresenceEntry> => {
  const [row, statuses] = await Promise.all([
    prisma.userTeamPresence.findUnique({ where: { userId_teamId: { userId, teamId } } }),
    prisma.userStatus.findMany({
      where: { organizationId, userId, OR: [{ teamId }, { teamId: null }] },
      include: { schedules: true, rules: true },
    }),
  ])
  return buildEntry(userId, row, resolveActiveStatus(statuses), Date.now())
}
