/** Retained dashboard bytes inherit source ownership, never pending-upload access. */
import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { resolveLiveEntitlements } from '@nessie/runtime'
import { resolveDashboardAccess } from '../access.js'
import { createDashboardMembership, resolveDashboardActor } from './dashboard-membership.js'
import { assertDashboardSourcesReadableForViewer, canReadDashboardSourceBasis } from './dashboard-source-access.js'
import { DashboardServiceError } from './dashboards.js'

export const canAccessDashboardSourceAttachment = async (
  prisma: PrismaClient,
  attachmentId: string,
  input: {
    organizationId: string; teamId: string; userId: string;
    isOrganizationAdmin?: boolean; uoaIdentity?: UoaSessionIdentity;
  },
): Promise<boolean | null> => {
  const [datasets, materials] = await Promise.all([
    prisma.dashboardDataset.findMany({ where: { attachmentId }, select: { sourceId: true } }),
    prisma.dashboardSourceMaterial.findMany({
      where: { originalAttachmentId: attachmentId }, select: { sourceId: true },
    }),
  ])
  const ids = [...new Set([...datasets, ...materials].map((row) => row.sourceId))]
  if (ids.length === 0) return null
  const sources = await prisma.dashboardDataSource.findMany({
    where: { id: { in: ids }, organizationId: input.organizationId, teamId: input.teamId, archivedAt: null },
    select: { id: true, kind: true, material: { select: { accessBasis: true } } },
  })
  if (sources.length === 0) return false
  const actor = await resolveDashboardActor(prisma, input)
  if (!actor) return false
  const entitlements = await resolveLiveEntitlements(prisma, { ...input, allowStoredIdentity: true })
  if (entitlements.kind === 'denied') return false
  if (entitlements.kind === 'uoa') {
    if (!entitlements.teamIds.includes(input.teamId)) return false
    const role = entitlements.organizationRole
    actor.role = role === 'owner' || role === 'admin' ? role : 'member'
  } else if (input.isOrganizationAdmin !== undefined) {
    actor.role = input.isOrganizationAdmin ? 'admin' : 'member'
  }
  const context = { prisma, actor, membership: createDashboardMembership(prisma, { authority: {
    teamId: input.teamId, uoaIdentity: input.uoaIdentity, liveEntitlements: entitlements,
  } }) }
  for (const source of sources) {
    if (source.kind !== 'static' || await canReadDashboardSourceBasis(context, source.material?.accessBasis)) return true
    // A dashboard view grant includes its validated source contents; it does
    // not publish the source registry to everyone else in that team.
    const owners = await prisma.dashboard.findMany({
      where: { organizationId: input.organizationId, widgets: { some: { sourceId: source.id } } },
      select: { id: true, organizationId: true, projectId: true },
    })
    const snapshots = await prisma.dashboardWidgetSnapshot.findMany({
      where: { organizationId: input.organizationId, dataset: { sourceId: source.id } },
      select: { dashboardId: true },
    })
    const frozenOwners = snapshots.length === 0 ? [] : await prisma.dashboard.findMany({
      where: { id: { in: snapshots.map((row) => row.dashboardId) }, organizationId: input.organizationId },
      select: { id: true, organizationId: true, projectId: true },
    })
    for (const dashboard of [...owners, ...frozenOwners]) {
      const decision = await resolveDashboardAccess({
        ...context, resource: { type: 'dashboard', id: dashboard.id }, capability: 'view',
      })
      if (!decision.allowed) continue
      try {
        await assertDashboardSourcesReadableForViewer(context, dashboard, [source.id])
        return true
      } catch (error) {
        // A source whose original audience no longer fits never becomes a
        // pending upload merely because its uploader can see this dashboard.
        if (!(error instanceof DashboardServiceError)) throw error
      }
    }
  }
  return false
}
