/**
 * A person's arrangement of a dashboard, versioned per sitting rather than
 * per drag (docs/dashboard-designer.md → "Live edits").
 *
 * Edit mode saves the layout at the end of every drag or resize. Each save is
 * still a full delta — revision claim, op log, realtime — but its version
 * snapshot replaces the one the same person's previous drag wrote, while that
 * snapshot is the dashboard's open version, is the newest, and was written
 * inside the quiet window. Leaving edit mode seals the open version; so does a
 * write by anyone else, which records its own version on top. Every decision
 * reads stored rows and timestamps, so it holds across API replicas.
 */

import type { Prisma } from '@prisma/client'
import { DashboardLayoutSchema, VERSION_QUIET_WINDOW_MS } from '@nessie/schemas'
import { assertDashboardAccess } from '../access.js'
import { summarizeChange, type DashboardContext } from './dashboards.js'

type Snapshot = {
  layout: Prisma.InputJsonValue
  presentation: Prisma.InputJsonValue
  widgets: { id: string; kind: string; spec: unknown }[]
}

type SummaryShape = Parameters<typeof summarizeChange>[0]

const summaryShape = (version: { layout: unknown; widgets: unknown } | null): SummaryShape | null => {
  const layout = DashboardLayoutSchema.safeParse(version?.layout)
  if (!version || !layout.success || !Array.isArray(version.widgets)) return null
  return { layout: layout.data, widgets: version.widgets as SummaryShape['widgets'] }
}

/**
 * Records a layout autosave's snapshot and returns the version id the
 * dashboard's `openVersionId` now names. `before` is the dashboard as this
 * delta found it; `previousRevision` is the revision it claimed.
 */
export const recordLayoutAutosaveVersion = async (
  tx: Prisma.TransactionClient,
  input: {
    authorId: string
    before: SummaryShape
    dashboardId: string
    openVersionId: string | null
    organizationId: string
    previousRevision: number
    revision: number
    snapshot: Snapshot
    summary: string
  },
): Promise<string> => {
  const open = input.openVersionId ? await tx.dashboardVersion.findFirst({
    where: {
      id: input.openVersionId,
      dashboardId: input.dashboardId,
      // Still the newest: nobody has recorded a version on top of it.
      versionNumber: input.previousRevision,
      authorType: 'user',
      authorId: input.authorId,
      createdAt: { gt: new Date(Date.now() - VERSION_QUIET_WINDOW_MS) },
    },
    select: { id: true },
  }) : null
  const data = {
    layout: input.snapshot.layout,
    presentation: input.snapshot.presentation,
    widgets: input.snapshot.widgets as unknown as Prisma.InputJsonValue,
  }
  if (!open) {
    const created = await tx.dashboardVersion.create({
      data: {
        ...data,
        organizationId: input.organizationId,
        dashboardId: input.dashboardId,
        versionNumber: input.revision,
        authorType: 'user',
        authorId: input.authorId,
        summary: input.summary,
      },
      select: { id: true },
    })
    return created.id
  }
  // The sitting's summary reads from where it started: the version before it.
  const base = await tx.dashboardVersion.findFirst({
    where: { dashboardId: input.dashboardId, versionNumber: { lt: input.previousRevision } },
    orderBy: { versionNumber: 'desc' },
    select: { layout: true, widgets: true },
  })
  const after = summaryShape({ layout: input.snapshot.layout, widgets: input.snapshot.widgets })
  await tx.dashboardVersion.update({
    where: { id: open.id },
    data: {
      ...data,
      // It now stands for this revision, so a later delta's pre-edit snapshot
      // (keyed by the revision it claims) finds it rather than duplicating it.
      versionNumber: input.revision,
      createdAt: new Date(),
      summary: after ? summarizeChange(summaryShape(base) ?? input.before, after) : input.summary,
    },
  })
  return open.id
}

/**
 * Leaving edit mode: the arrangement the person's autosaves wrote is a sealed
 * version from here on. Their next drag records a new one.
 */
export const sealDashboardLayoutVersion = async (
  context: DashboardContext,
  dashboardId: string,
): Promise<{ sealed: boolean }> => {
  await assertDashboardAccess({
    prisma: context.prisma,
    membership: context.membership,
    actor: context.actor,
    resource: { type: 'dashboard', id: dashboardId },
    capability: 'edit',
  })
  const sealed = await context.prisma.dashboard.updateMany({
    where: { id: dashboardId, organizationId: context.actor.organizationId, openVersionId: { not: null } },
    data: { openVersionId: null },
  })
  return { sealed: sealed.count > 0 }
}
