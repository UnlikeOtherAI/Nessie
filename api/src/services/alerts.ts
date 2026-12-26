import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient, UserAlertKind } from '@prisma/client'
import { sectionAlertFilter } from './alert-section-access.js'
import { visibleUserAlertWhere } from '@nessie/db'
import {
  buildPage,
  decodeKeysetCursor,
  resolvePageLimit,
  type PaginationDirection,
  type PaginationMeta,
} from '@nessie/schemas'

import type { UserAlertRecord } from '../contracts/alerts.js'
import { readVisibleAlertPage } from './alert-page.js'
import { alertInclude, alertIncludeForKinds, alertProjectId, budgetScopeNamesFor, mapAlertRecord,
  type AlertWithRelations } from './alert-record-mapping.js'
import { consumeAlertReaderAuthority, type AlertReader, type AlertReaderInput } from './alert-reader-authority.js'
import { requestAdmissionFactsOf } from './request-admission-cache.js'
import type { UserAlertReaderAuthority } from '@nessie/db'

type ReaderInput = AlertReaderInput & {
  currentTeamIds?: string[]
  /** The request's one admission (`admitAlertReader`); without it the read consumes its own. */
  reader?: AlertReader
}

/** The reader's authority and announcement teams: the request's admission, or one consumed here. */
const resolveReader = async (
  prisma: PrismaClient, input: ReaderInput,
): Promise<{ currentAuthority?: UserAlertReaderAuthority; currentTeamIds?: string[] }> =>
  input.reader ?? { currentAuthority: await consumeAlertReaderAuthority(prisma, input),
    currentTeamIds: input.currentTeamIds }

// An announcement is the team's whose room it is in: a shared room's team is
// its channel root's (`Project.teamId`), never its hidden system team.
const announcementVisibilityWhere = (teamIds?: string[]): Prisma.UserAlertWhereInput =>
  teamIds === undefined ? {} : { OR: [
    { isAnnouncement: false },
    { channel: { is: { project: { is: { teamId: { in: teamIds } } } } } },
    { channel: { is: { teamId: { in: teamIds } } } },
  ] }

/** Group in PostgreSQL. Prisma distinct would send the recipient's entire history to the API. */
const loadPresentAlertKinds = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  where: Prisma.UserAlertWhereInput,
): Promise<UserAlertKind[]> => {
  const rows = await prisma.userAlert.groupBy({ by: ['kind'], where })
  return rows.map(row => row.kind)
}

/** The same set of kinds limits both authority lookups and the final visibility predicate. */
const alertReadScope = async (
  prisma: PrismaClient, input: ReaderInput, unreadOnly: boolean,
) => {
  const recipient = {
    organizationId: input.organizationId, userId: input.userId, ...(unreadOnly ? { readAt: null } : {}),
  }
  const [reader, presentKinds] = await Promise.all([
    resolveReader(prisma, input),
    loadPresentAlertKinds(prisma, recipient),
  ])
  if (presentKinds.length === 0) return null
  const needsBilling = presentKinds.includes('billing_attention') || presentKinds.includes('billing_funding_request')
  const [sectionFilter, billing] = await Promise.all([
    sectionAlertFilter(prisma, input, presentKinds),
    reader.currentAuthority && needsBilling ? input.reader?.loadBillingAuthority?.() : undefined,
  ])
  const currentAuthority = reader.currentAuthority && billing ? { ...reader.currentAuthority, ...billing }
    : reader.currentAuthority
  const admitted = requestAdmissionFactsOf(input.sourceActor)
  const viewerIsGuest = admitted && admitted.teamId === input.teamId && admitted.userId === input.userId
    ? admitted.isGuest
    : undefined
  const visibleForKinds = (kinds: readonly UserAlertKind[]): Prisma.UserAlertWhereInput => ({
    AND: [
      visibleUserAlertWhere({
        ...input, currentAuthority, onlyKinds: kinds,
        ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
      }),
      sectionFilter,
      announcementVisibilityWhere(reader.currentTeamIds),
      ...(unreadOnly ? [{ readAt: null }] : []),
    ],
  })
  const visible = visibleForKinds(presentKinds)
  return { recipient, visible, visibleForKinds, presentKinds }
}

export const listUserAlerts = async (
  prisma: PrismaClient,
  input: ReaderInput & {
    cursor?: string
    direction?: PaginationDirection
    limit?: number
    unreadOnly?: boolean
    /** Count every matching record for `meta.total`. Only the full Alerts page asks; the bell does not. */
    includeTotal?: boolean
    personNames?: (ids: readonly string[]) => Promise<ReadonlyMap<string, string | null>>
  },
): Promise<{
  // The paged-list contract: `data` IS the page of records and `meta` carries
  // the cursors and, when asked for, the total (docs/standards/design-system.md
  // → "a big element is one contract from the API to the pixel"). The unread
  // count is its own fact and is served by
  // `GET /api/v1/messaging/alerts/summary`; returning it inside the page made this endpoint
  // the one list `usePagedList` could not read.
  data: UserAlertRecord[]
  meta: PaginationMeta
}> => {
  const limit = resolvePageLimit(input.limit)
  const scope = await alertReadScope(prisma, input, !!input.unreadOnly)
  const parsed = decodeKeysetCursor(input.cursor)
  if (!scope) {
    const empty = buildPage({
      direction: input.direction,
      hasCursor: Boolean(parsed),
      limit,
      rows: [] as AlertWithRelations[],
      total: input.includeTotal ? 0 : undefined,
    })
    return { data: [], meta: empty.meta }
  }
  // The total is counted against the same filters before the cursor is applied;
  // run it alongside the page read when requested so both share one round trip.
  // Evaluating each alert kind in its own small query avoids PostgreSQL
  // planning one large multi-kind OR across unrelated relations.
  const [total, rows] = await Promise.all([
    input.includeTotal
      ? (scope.presentKinds.length > 1
          ? Promise.all(scope.presentKinds.map((kind) =>
              prisma.userAlert.count({ where: scope.visibleForKinds([kind]) }),
            )).then((counts) => counts.reduce((sum, count) => sum + count, 0))
          : prisma.userAlert.count({ where: scope.visible }))
      : Promise.resolve(undefined),
    readVisibleAlertPage(prisma, {
      recipient: scope.recipient,
      visible: scope.visible,
      cursor: parsed,
      backwards: input.direction === 'backward',
      take: limit + 1,
      read: async (where, orderBy, candidates) => {
        const byKind = new Map<UserAlertKind, string[]>()
        let allHaveKind = candidates.length > 0
        for (const candidate of candidates) {
          if (!candidate.kind) {
            allHaveKind = false
            break
          }
          const ids = byKind.get(candidate.kind)
          if (ids) ids.push(candidate.id)
          else byKind.set(candidate.kind, [candidate.id])
        }
        if (!allHaveKind || byKind.size === 0) {
          return prisma.userAlert.findMany({
            where,
            orderBy,
            include: alertIncludeForKinds(scope.presentKinds),
          }) as Promise<AlertWithRelations[]>
        }
        if (byKind.size === 1) {
          const [kind, ids] = [...byKind.entries()][0]!
          return prisma.userAlert.findMany({
            where: { AND: [scope.visibleForKinds([kind]), { id: { in: ids } }] },
            orderBy,
            include: alertIncludeForKinds([kind]),
          }) as Promise<AlertWithRelations[]>
        }
        const groups = await Promise.all([...byKind.entries()].map(([kind, ids]) =>
          prisma.userAlert.findMany({
            where: { AND: [scope.visibleForKinds([kind]), { id: { in: ids } }] },
            include: alertIncludeForKinds([kind]),
          }) as Promise<AlertWithRelations[]>,
        ))
        const byId = new Map<string, AlertWithRelations>()
        for (const group of groups) {
          for (const row of group) byId.set(row.id, row)
        }
        return candidates.flatMap((candidate) => {
          const row = byId.get(candidate.id)
          return row ? [row] : []
        })
      },
    }),
  ])

  const page = buildPage({
    direction: input.direction,
    hasCursor: Boolean(parsed),
    limit,
    rows,
    total,
  })

  const [budgetScopeNames, names] = await Promise.all([
    budgetScopeNamesFor(prisma, input.organizationId, page.data),
    input.personNames?.(page.data.flatMap((alert) => alert.actorUserId ? [alert.actorUserId] : []))
      ?? Promise.resolve(undefined),
  ])
  return {
    data: page.data.map((alert) => mapAlertRecord(alert, budgetScopeNames, names)),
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
  input: ReaderInput,
): Promise<{
  assignedWork: AttentionSummarySection
  knowledge: AttentionSummarySection
  unreadCount: number
}> => {
  const scope = await alertReadScope(prisma, input, true)
  // Only Board and Docs badges need individual alert ids for their version stamps.
  if (!scope) {
    return {
      assignedWork: { projects: {}, total: 0, versions: {} },
      knowledge: { projects: {}, total: 0, versions: {} },
      unreadCount: 0,
    }
  }
  type SummaryAlertRow = {
    id: string
    kind: UserAlertKind
    projectId: string | null
    task?: { projectId: string | null } | null
  }
  const summaryRows: SummaryAlertRow[] = []
  let unreadCount = 0
  if (scope.presentKinds.length === 1) {
    const kind = scope.presentKinds[0]!
    if (kind === 'task_assigned' || kind === 'knowledge_published') {
      const rows = await prisma.userAlert.findMany({
        where: scope.visible,
        select: { id: true, kind: true, projectId: true, ...(kind === 'task_assigned' ? { task: alertInclude.task } : {}) },
      })
      summaryRows.push(...rows)
      unreadCount = rows.length
    } else {
      unreadCount = await prisma.userAlert.count({ where: scope.visible })
    }
  } else {
    const results = await Promise.all(scope.presentKinds.map(async (kind) => {
      const where = scope.visibleForKinds([kind])
      if (kind === 'task_assigned' || kind === 'knowledge_published') {
        const rows = await prisma.userAlert.findMany({
          where,
          select: { id: true, kind: true, projectId: true, ...(kind === 'task_assigned' ? { task: alertInclude.task } : {}) },
        })
        return { count: rows.length, rows }
      }
      return { count: await prisma.userAlert.count({ where }), rows: [] as typeof summaryRows }
    }))
    for (const result of results) {
      unreadCount += result.count
      if (result.rows.length > 0) summaryRows.push(...result.rows)
    }
  }
  const assignedWork: AttentionSummaryAccumulator = {
    projects: {}, total: 0, versions: {}, alertIds: {},
  }
  const knowledge: AttentionSummaryAccumulator = {
    projects: {}, total: 0, versions: {}, alertIds: {},
  }
  for (const row of summaryRows) {
    if (row.kind !== 'task_assigned' && row.kind !== 'knowledge_published') continue
    const category = row.kind === 'task_assigned' ? assignedWork : knowledge
    category.total += 1
    const projectId = alertProjectId(row)
    if (!projectId) continue
    category.projects[projectId] = (category.projects[projectId] ?? 0) + 1
    const alertIds = category.alertIds[projectId] ?? []
    alertIds.push(row.id)
    category.alertIds[projectId] = alertIds
  }
  return {
    assignedWork: finalizeAttentionSummary(assignedWork),
    knowledge: finalizeAttentionSummary(knowledge),
    unreadCount,
  }
}

export const markUserAlertsRead = async (
  prisma: PrismaClient,
  input: {
    sourceActor?: AlertReaderInput['sourceActor']
    organizationId: string
    userId: string
    ids?: string[]
    all?: boolean
    /** Fresh UOA capability; applies only to organisation funding-request notices. */
    billingAuthority?: Pick<UserAlertReaderAuthority, 'billingManager' | 'billingScopeKey'>
    surface?: {
      kind: 'task_assigned' | 'knowledge_published'
      projectId: string
    }
    currentTeamIds?: string[]
    /** The reader's selected team (`visibleUserAlertWhere`): the bell is that team's. */
    teamId: string
  },
): Promise<MarkUserAlertsReadResult> => prisma.$transaction(async tx => {
  const [admitted, sectionFilter, presentKinds] = await Promise.all([
    consumeAlertReaderAuthority(tx, input),
    sectionAlertFilter(tx, input),
    loadPresentAlertKinds(tx, {
      organizationId: input.organizationId,
      userId: input.userId,
      readAt: null,
    }),
  ])
  const currentAuthority = admitted ? { ...admitted, ...input.billingAuthority } : undefined
  if (presentKinds.length === 0) {
    return { read: 0, unreadCount: 0, readAt: new Date(), readAlerts: [] }
  }
  const surfaceWhere: Prisma.UserAlertWhereInput | null = input.surface
    ? {
        kind: input.surface.kind,
        ...(input.surface.kind === 'task_assigned'
          ? { task: { is: { projectId: input.surface.projectId } } }
          : { projectId: input.surface.projectId }),
      }
    : null
  const where: Prisma.UserAlertWhereInput = {
    AND: [
      visibleUserAlertWhere({ ...input, currentAuthority, onlyKinds: presentKinds }),
      announcementVisibilityWhere(input.currentTeamIds), sectionFilter,
      { readAt: null },
      ...(surfaceWhere ? [surfaceWhere] : input.all ? [] : [{ id: { in: input.ids ?? [] } }]),
    ],
  }

  // Read the affected rows first so the route can publish per-channel
  // `alert.read` realtime events; updateMany returns only a count. For a
  // project surface this is also the server-side snapshot: the exact IDs are
  // repeated below, so an alert committed after this select cannot be cleared.
  const readAlerts = await tx.userAlert.findMany({
    where,
    select: { id: true, channelId: true },
  })
  const readAt = new Date()
  let read = 0
  if (readAlerts.length > 0) {
    await consumeAlertReaderAuthority(tx, input)
    const updated = await tx.userAlert.updateMany({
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
    unreadCount: await tx.userAlert.count({
      where: {
        AND: [
          visibleUserAlertWhere({ ...input, currentAuthority, onlyKinds: presentKinds }),
          sectionFilter,
          announcementVisibilityWhere(input.currentTeamIds),
          { readAt: null },
        ],
      },
    }),
    readAt,
    readAlerts,
  }
})
