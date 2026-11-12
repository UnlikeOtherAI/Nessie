/**
 * Dashboard CRUD, layout, and version history.
 *
 * These functions are the ones the UI's buttons call, and — per the standing
 * rule — the ones the agent tools call too. There is no second path: an agent
 * moving a widget runs exactly the code a drag runs, so the two cannot drift in
 * behaviour or in authorization.
 *
 * Versions capture STRUCTURE only. Data has its own immutable lineage in
 * datasets and snapshots, so a version can never resurrect stale numbers.
 */

import { dashboardPresentationForReader } from './dashboard-presentation-read.js'
import type { PreparedStaticSourceAuthority } from './dashboard-static-authority.js'
import type { PreparedDashboardSourceAuthority } from './dashboard-source-authority.js'
import { currentDashboardActor } from './dashboard-actor.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { DASHBOARD_DESIGNER_BLUEPRINT, ensureGlobalAgent, projectInTeamWhere } from '@nessie/team-admin'
import { provisionDashboardConversation } from './dashboard-conversations.js'
import { assertDashboardContentReadable } from './dashboard-source-access.js'
import {
  buildPage, decodeKeysetCursor, resolvePageLimit, type PaginationParams,
  DashboardLayoutSchema,
  DashboardPresentationSchema,
  DASHBOARD_GRID_COLUMNS,
  DASHBOARD_WIDGET_SIZES,
  isAdminRole,
  WidgetDefinitionSchema,
  type DashboardLayout,
  type DashboardWidgetKind,
  type WidgetDefinition,
} from '@nessie/schemas'
import {
  assertDashboardAccess,
  type DashboardActor,
  type DashboardMembership,
} from '../access.js'

import { DashboardServiceError } from './dashboard-errors.js'
export { DashboardServiceError } from './dashboard-errors.js'

export type DashboardPrisma = PrismaClient | Prisma.TransactionClient

export type DashboardContext = {
  prisma: DashboardPrisma
  membership: DashboardMembership
  actor: DashboardActor
  /** Request-local original-author admission prepared before entering a transaction. */
  sourceAuthorities?: Map<string, PreparedDashboardSourceAuthority>
  staticSourceAuthorities?: Map<string, PreparedStaticSourceAuthority>
}

/** Retains external authority while database membership checks share the transaction. */
export const dashboardTransactionContext = (
  context: DashboardContext, tx: Prisma.TransactionClient,
): DashboardContext => ({
  ...context, prisma: tx,
  membership: context.membership.forTransaction?.(tx) ?? context.membership,
})

const EMPTY_LAYOUT: DashboardLayout = { lg: [], md: [], sm: [] }
const EMPTY_PRESENTATION = DashboardPresentationSchema.parse({})

/**
 * Lists the dashboards the actor may read, narrowed to one project when the
 * caller names one.
 *
 * The narrowing is the caller's, never the session's — Rule zero §2, and the
 * specific mistake that once hid people's own documents from them. A caller
 * that names no project gets every project's dashboards it may read, which is
 * what a cross-project search needs.
 */
export const listDashboardsForActor = async (
  context: DashboardContext,
  filter: { projectId?: string } = {},
) => {
  const { prisma, membership } = context
  const actor = await currentDashboardActor(prisma, context.actor, membership.selectedTeamId)
  const isManager = isAdminRole(actor.role)

  const candidates = await prisma.dashboard.findMany({
    where: {
      organizationId: actor.organizationId,
      project: { is: { AND: [projectInTeamWhere(membership.selectedTeamId ?? '')],
        channelRoot: false, deletedAt: null } },
      archivedAt: null,
      ...(filter.projectId ? { projectId: filter.projectId } : {}),
    },
    orderBy: { updatedAt: 'desc' },
    take: 200,
  })

  const subjects = await membership.subjectsForActor(actor)
  const grants = await prisma.dashboardGrant.findMany({
    where: {
      organizationId: actor.organizationId,
      resourceType: 'dashboard',
      revokedAt: null,
      OR: subjects.map((subject) => ({ subjectType: subject.type, subjectId: subject.id })),
    },
    select: { resourceId: true, expiresAt: true },
  })
  const now = Date.now()
  const granted = new Set(
    grants
      .filter((grant) => !grant.expiresAt || grant.expiresAt.getTime() > now)
      .map((grant) => grant.resourceId),
  )

  // One home, one question: are you in the project? A grant still widens that
  // for a named subject, which is how a dashboard reaches somebody outside the
  // project without a second home to live in.
  const visible = await Promise.all(
    candidates.map(async (dashboard) =>
      isManager || granted.has(dashboard.id)
        || (await membership.isProjectMember(actor.userId, dashboard.projectId))
        ? dashboard
        : null),
  )
  const readable = []
  for (const dashboard of visible) {
    if (!dashboard) continue
    try {
      await assertDashboardContentReadable(context, dashboard)
      readable.push({ ...dashboard,
        presentation: await dashboardPresentationForReader(context, dashboard.presentation) })
    } catch (error) {
      if (!(error instanceof DashboardServiceError)) throw error
    }
  }
  return readable
}

export const createDashboard = async (
  context: DashboardContext,
  input: {
    title: string
    description?: string
    projectId: string
    createdByType?: 'user' | 'agent'
  },
) => {
  const { prisma, membership } = context
  const actor = await currentDashboardActor(prisma, context.actor, membership.selectedTeamId)

  // Creating inside a project requires belonging to it: the project is the
  // dashboard's audience, so this is an audience decision. It was one of four
  // such checks, one per home; there is one home now, so there is one check.
  if (!(await membership.isProjectInSelectedTeam(input.projectId))
    || !(await membership.isProjectMember(actor.userId, input.projectId))) {
    throw new DashboardServiceError(
      403,
      'DASHBOARD_SCOPE_FORBIDDEN',
      'not a member of that project',
    )
  }

  const create = async (tx: Prisma.TransactionClient) => {
    await currentDashboardActor(tx, actor, membership.selectedTeamId)
    const transactionMembership = dashboardTransactionContext(context, tx).membership
    if (!await transactionMembership.isProjectInSelectedTeam(input.projectId)
      || !await transactionMembership.isProjectMember(actor.userId, input.projectId)) {
      throw new DashboardServiceError(403, 'DASHBOARD_SCOPE_FORBIDDEN', 'not a member of that project')
    }
    const agentId = await ensureGlobalAgent(tx, DASHBOARD_DESIGNER_BLUEPRINT, actor.organizationId)
    const dashboard = await tx.dashboard.create({
      data: {
        organizationId: actor.organizationId,
        projectId: input.projectId,
        title: input.title,
        description: input.description ?? null,
        layout: EMPTY_LAYOUT as unknown as Prisma.InputJsonValue,
        presentation: EMPTY_PRESENTATION as unknown as Prisma.InputJsonValue,
        createdByType: input.createdByType ?? 'user',
        createdBy: actor.userId,
      },
    })
    await provisionDashboardConversation(tx, dashboard, agentId, actor.userId)
    return dashboard
  }
  return '$transaction' in prisma ? prisma.$transaction(create) : create(prisma)
}

export const getDashboardWithWidgets = async (context: DashboardContext, dashboardId: string) => {
  await assertDashboardAccess({
    prisma: context.prisma,
    membership: context.membership,
    actor: context.actor,
    resource: { type: 'dashboard', id: dashboardId },
    capability: 'view',
  })

  const dashboard = await context.prisma.dashboard.findFirst({
    where: { id: dashboardId, organizationId: context.actor.organizationId },
    include: { widgets: { orderBy: { createdAt: 'asc' }, select: {
      id: true, organizationId: true, dashboardId: true, sourceId: true, kind: true, schemaVersion: true,
      spec: true, lockedAt: true, createdAt: true, updatedAt: true,
    } } },
  })
  if (!dashboard) {
    throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
  }
  await assertDashboardContentReadable(context, dashboard)
  return { ...dashboard, presentation: await dashboardPresentationForReader(context, dashboard.presentation) }
}

/** The parent read checks current and retained source history together. */
export const listDashboardVersions = async (
  context: DashboardContext, dashboardId: string, query: PaginationParams = {},
) => {
  await getDashboardWithWidgets(context, dashboardId)
  const where = { dashboardId, organizationId: context.actor.organizationId }
  const cursor = decodeKeysetCursor(query.cursor)
  const backward = query.direction === 'backward'
  if (query.cursor && !cursor) {
    throw new DashboardServiceError(400, 'DASHBOARD_VERSION_CURSOR_INVALID', 'history cursor is invalid')
  }
  // The opaque shared cursor identifies a snapshot; its logical revision is
  // the ordering key, including when several snapshots have the same time.
  const snapshot = cursor ? await context.prisma.dashboardVersion.findFirst({
    where: { ...where, id: cursor.id, createdAt: cursor.createdAt }, select: { versionNumber: true },
  }) : null
  if (cursor && !snapshot) {
    throw new DashboardServiceError(404, 'DASHBOARD_VERSION_NOT_FOUND', 'history boundary not found')
  }
  const boundary: Prisma.DashboardVersionWhereInput = snapshot
    ? { versionNumber: backward ? { gt: snapshot.versionNumber } : { lt: snapshot.versionNumber } } : {}
  const limit = resolvePageLimit(query.limit)
  const [total, rows] = await Promise.all([
    context.prisma.dashboardVersion.count({ where }),
    context.prisma.dashboardVersion.findMany({ where: { AND: [where, boundary] }, take: limit + 1,
      orderBy: { versionNumber: backward ? 'asc' : 'desc' } }),
  ])
  const projected = await Promise.all(rows.map(async row => ({ ...row,
    presentation: await dashboardPresentationForReader(context, row.presentation),
  })))
  return buildPage({ rows: projected, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
}

/**
 * Validates a layout against the grid and each kind's declared size limits.
 *
 * The same check runs for a drag and for an agent's move tool, which is what
 * makes "an agent cannot produce a layout a person could not have dragged"
 * true rather than aspirational.
 */
export const validateLayout = (
  layout: DashboardLayout,
  widgetKinds: Map<string, DashboardWidgetKind>,
): void => {
  const parsed = DashboardLayoutSchema.parse(layout)
  for (const [breakpoint, rects] of Object.entries(parsed)) {
    const columns = DASHBOARD_GRID_COLUMNS[breakpoint as keyof typeof DASHBOARD_GRID_COLUMNS]
    for (const rect of rects) {
      const kind = widgetKinds.get(rect.widgetId)
      if (!kind) {
        throw new DashboardServiceError(
          400,
          'DASHBOARD_LAYOUT_UNKNOWN_WIDGET',
          `layout references widget ${rect.widgetId}, which is not on this dashboard`,
        )
      }
      if (rect.x + rect.w > columns) {
        throw new DashboardServiceError(
          400,
          'DASHBOARD_LAYOUT_OUT_OF_BOUNDS',
          `widget overflows the ${breakpoint} grid (${columns} columns)`,
        )
      }
      const size = DASHBOARD_WIDGET_SIZES[kind]
      if (rect.w < size.minW || rect.h < size.minH) {
        throw new DashboardServiceError(
          400,
          'DASHBOARD_LAYOUT_TOO_SMALL',
          `a ${kind} widget needs at least ${size.minW}x${size.minH}`,
        )
      }
    }
  }
}

/**
 * Composes a change summary from the operation log.
 *
 * Structural facts only — which widgets appeared, disappeared, or moved. This
 * never reads message or data content, so the no-string-matching rule does not
 * apply: nothing here is interpreting what anything means.
 */
export const summarizeChange = (
  before: { widgets: { id: string; kind: string }[]; layout: DashboardLayout },
  after: { widgets: { id: string; kind: string }[]; layout: DashboardLayout },
): string => {
  const beforeIds = new Set(before.widgets.map((widget) => widget.id))
  const afterIds = new Set(after.widgets.map((widget) => widget.id))

  const added = after.widgets.filter((widget) => !beforeIds.has(widget.id))
  const removed = before.widgets.filter((widget) => !afterIds.has(widget.id))

  const beforeRects = new Map(before.layout.lg.map((rect) => [rect.widgetId, rect]))
  const moved = after.layout.lg.filter((rect) => {
    const previous = beforeRects.get(rect.widgetId)
    if (!previous) return false
    return previous.x !== rect.x || previous.y !== rect.y
      || previous.w !== rect.w || previous.h !== rect.h
  })

  const clauses: string[] = []
  if (added.length > 0) {
    clauses.push(`added ${added.map((widget) => widget.kind).join(', ')}`)
  }
  if (removed.length > 0) {
    clauses.push(`removed ${removed.length} widget${removed.length === 1 ? '' : 's'}`)
  }
  if (moved.length > 0) {
    clauses.push(`rearranged ${moved.length} widget${moved.length === 1 ? '' : 's'}`)
  }
  if (clauses.length === 0) return 'Updated the dashboard'

  const shown = clauses.slice(0, 3).join(', ')
  const rest = clauses.length - 3
  return rest > 0 ? `${shown}, and ${rest} more change${rest === 1 ? '' : 's'}` : shown
}

/** Appends a version. History only ever grows — restore appends too. */
export const recordDashboardVersion = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: {
    organizationId: string
    dashboardId: string
    layout: DashboardLayout
    widgets: { id: string; kind: string; spec: unknown }[]
    authorType: 'user' | 'agent'
    authorId: string
    runId?: string | null
    summary: string
  },
) => {
  const latest = await prisma.dashboardVersion.findFirst({
    where: { dashboardId: input.dashboardId },
    orderBy: { versionNumber: 'desc' },
    select: { versionNumber: true },
  })

  return prisma.dashboardVersion.create({
    data: {
      organizationId: input.organizationId,
      dashboardId: input.dashboardId,
      versionNumber: (latest?.versionNumber ?? 0) + 1,
      layout: input.layout as unknown as Prisma.InputJsonValue,
      widgets: input.widgets as unknown as Prisma.InputJsonValue,
      authorType: input.authorType,
      authorId: input.authorId,
      runId: input.runId ?? null,
      summary: input.summary,
    },
  })
}

/** Re-parses a stored spec. A row is untrusted: schema drift must not render. */
export const readStoredWidgetSpec = (spec: unknown): WidgetDefinition | null => {
  const parsed = WidgetDefinitionSchema.safeParse(spec)
  return parsed.success ? parsed.data : null
}
