import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  visibleUserAlertWhere,
  type UserAlertCurrentAuthority,
  type UserAlertTeamProductScope,
} from '@nessie/db'
import {
  buildPage,
  decodeKeysetCursor,
  resolvePageLimit,
  type PaginationDirection,
  type PaginationMeta,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import type { readUoaTeamName } from '@nessie/team-admin'
import { alertInclude, projectAlertRecords } from './alert-record-projection.js'
import type { UserAlertRecord } from '../contracts/alerts.js'

type AlertVisibilityInput = {
  organizationId: string
  teamId: string
  userId: string
  currentTeamIds?: string[]
  currentAuthority?: UserAlertCurrentAuthority
  teamProductScopes?: readonly UserAlertTeamProductScope[]
}
// User alerts (#246): org-scoped, per-user reads of the durable UserAlert
// store. Every query is pinned to BOTH the caller's organization and the
// caller's user id — alerts are private to their recipient.

const unreadCount = (
  prisma: PrismaClient,
  input: AlertVisibilityInput,
): Promise<number> =>
  prisma.userAlert.count({ where: { AND: [visibleUserAlertWhere(input),
    announcementVisibilityWhere(input.currentTeamIds), { readAt: null }],
  } })

// An announcement is the team's whose room it is in: a shared room's team is
// its channel root's (`Project.teamId`), never its hidden system team.
const announcementVisibilityWhere = (teamIds?: string[]): Prisma.UserAlertWhereInput =>
  teamIds === undefined ? {} : { OR: [
    { isAnnouncement: false },
    { channel: { is: { project: { is: { teamId: { in: teamIds } } } } } },
    { channel: { is: { teamId: { in: teamIds } } } },
  ] }

export const listUserAlerts = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    userId: string
    cursor?: string
    direction?: PaginationDirection
    limit?: number
    unreadOnly?: boolean
    currentTeamIds?: string[]
    personNames?: (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>
    /** The reader's selected team (`visibleUserAlertWhere`): the bell is that team's. */
    teamId: string
    currentAuthority?: UserAlertCurrentAuthority
    teamProductScopes?: readonly UserAlertTeamProductScope[]
    uoaIdentity?: UoaSessionIdentity
    readTeamName?: typeof readUoaTeamName
    uoaConfigured?: boolean
  },
): Promise<{
  // The paged-list contract: `data` IS the page of records and `meta` carries
  // the cursors and the total (docs/standards/design-system.md → "a big
  // element is one contract from the API to the pixel"). The unread count is
  // its own fact and is served by
  // `GET /api/alerts/summary`; returning it inside the page made this endpoint
  // the one list `usePagedList` could not read.
  data: UserAlertRecord[]
  meta: PaginationMeta
}> => {
  const limit = resolvePageLimit(input.limit)
  const conditions: Prisma.UserAlertWhereInput[] = [
    visibleUserAlertWhere(input),
    announcementVisibilityWhere(input.currentTeamIds),
    ...(input.unreadOnly ? [{ readAt: null }] : []),
  ]

  // The total is counted against the same filters but before the cursor is
  // applied: "26–50 of 134" has to mean 134 matching records, not 134 records
  // after the one this page starts at.
  const total = await prisma.userAlert.count({ where: { AND: conditions } })

  const parsed = decodeKeysetCursor(input.cursor)
  const backwards = input.direction === 'backward'
  if (parsed) {
    conditions.push({ OR: [
      { createdAt: { [backwards ? 'gt' : 'lt']: parsed.createdAt } },
      { createdAt: parsed.createdAt, id: { [backwards ? 'gt' : 'lt']: parsed.id } },
    ] })
  }

  const rows = await prisma.userAlert.findMany({
    where: { AND: conditions },
    orderBy: backwards
      ? [{ createdAt: 'asc' }, { id: 'asc' }]
      : [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    include: alertInclude,
  })

  const page = buildPage({
    direction: input.direction,
    hasCursor: Boolean(parsed),
    limit,
    rows,
    total,
  })

  return {
    data: await projectAlertRecords(prisma, page.data, {
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.userId,
      currentAuthority: input.currentAuthority,
      uoaIdentity: input.uoaIdentity,
      personNames: input.personNames,
      readTeamName: input.readTeamName,
      uoaConfigured: input.uoaConfigured,
    }),
    meta: page.meta,
  }
}

export type MarkUserAlertsReadResult = {
  read: number
  unreadCount: number
  readAt: Date
  // Channel ids that had alerts marked read. Existing channel-scoped realtime
  // frames can synchronize these safely; private attention kinds reconcile by
  // their short client refresh instead of being exposed to another channel.
  readAlerts: { id: string; channelId: string | null }[]
}

type AttentionSummarySection = {
  projects: Record<string, number>
  total: number
  versions: Record<string, string>
}

type AttentionSummaryAccumulator = AttentionSummarySection & {
  alertIds: Record<string, string[]>
}

const attentionVersion = (alertIds: string[]): string =>
  createHash('sha256').update(alertIds.sort().join(',')).digest('base64url')

const finalizeAttentionSummary = (
  section: AttentionSummaryAccumulator,
): AttentionSummarySection => {
  for (const [projectId, alertIds] of Object.entries(section.alertIds)) {
    section.versions[projectId] = attentionVersion(alertIds)
  }
  return { projects: section.projects, total: section.total, versions: section.versions }
}

export const getAttentionSummary = async (
  prisma: PrismaClient,
  input: AlertVisibilityInput,
): Promise<{
  assignedWork: AttentionSummarySection
  knowledge: AttentionSummarySection
  unreadCount: number
}> => {
  const rows = await prisma.userAlert.findMany({
    where: {
      AND: [visibleUserAlertWhere(input), announcementVisibilityWhere(input.currentTeamIds)],
      readAt: null,
      kind: { in: ['task_assigned', 'knowledge_published'] },
    },
    select: { id: true, kind: true, projectId: true },
  })
  const assignedWork: AttentionSummaryAccumulator = {
    projects: {}, total: 0, versions: {}, alertIds: {},
  }
  const knowledge: AttentionSummaryAccumulator = {
    projects: {}, total: 0, versions: {}, alertIds: {},
  }
  for (const row of rows) {
    const category = row.kind === 'task_assigned' ? assignedWork : knowledge
    category.total += 1
    if (!row.projectId) continue
    category.projects[row.projectId] = (category.projects[row.projectId] ?? 0) + 1
    const alertIds = category.alertIds[row.projectId] ?? []
    alertIds.push(row.id)
    category.alertIds[row.projectId] = alertIds
  }
  return {
    assignedWork: finalizeAttentionSummary(assignedWork),
    knowledge: finalizeAttentionSummary(knowledge),
    unreadCount: await unreadCount(prisma, input),
  }
}

export const markUserAlertsRead = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    userId: string
    ids?: string[]
    all?: boolean
    surface?: {
      kind: 'task_assigned' | 'knowledge_published'
      projectId: string
    }
    currentTeamIds?: string[]
    /** The reader's selected team (`visibleUserAlertWhere`): the bell is that team's. */
    teamId: string
    currentAuthority?: UserAlertCurrentAuthority
    teamProductScopes?: readonly UserAlertTeamProductScope[]
  },
): Promise<MarkUserAlertsReadResult> => {
  const surfaceWhere: Prisma.UserAlertWhereInput | null = input.surface
    ? {
        kind: input.surface.kind,
        projectId: input.surface.projectId,
      }
    : null
  const where: Prisma.UserAlertWhereInput = {
    AND: [
      visibleUserAlertWhere(input),
      announcementVisibilityWhere(input.currentTeamIds),
      { readAt: null },
      ...(surfaceWhere ? [surfaceWhere] : input.all ? [] : [{ id: { in: input.ids ?? [] } }]),
    ],
  }

  // Read the affected rows first so the route can publish per-channel
  // `alert.read` realtime events; updateMany returns only a count. For a
  // project surface this is also the server-side snapshot: the exact IDs are
  // repeated below, so an alert committed after this select cannot be cleared.
  const readAlerts = await prisma.userAlert.findMany({
    where,
    select: { id: true, channelId: true },
  })
  const readAt = new Date()
  let read = 0
  if (readAlerts.length > 0) {
    const updated = await prisma.userAlert.updateMany({
      // Repeat the complete authorization/lifecycle predicate at mutation
      // time. A task reassignment or access revocation between the selection
      // and this write must not let a stale screen alter an unrelated row.
      where: {
        AND: [
          where,
          { id: { in: readAlerts.map((alert) => alert.id) } },
        ],
      },
      data: { readAt },
    })
    read = updated.count
  }

  return {
    read,
    unreadCount: await unreadCount(prisma, input),
    readAt,
    readAlerts,
  }
}
