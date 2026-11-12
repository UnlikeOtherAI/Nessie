/** Retained dashboard bytes inherit source ownership, never pending-upload access. */
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { createDashboardMembership, resolveDashboardActor } from './dashboard-membership.js'
import { assertDashboardSourceReadable } from './dashboard-source-access.js'
import { DashboardServiceError } from './dashboards.js'

export const canAccessDashboardSourceAttachment = async (
  prisma: PrismaClient,
  attachmentId: string,
  input: {
    organizationId: string; teamId: string; userId: string;
    isOrganizationAdmin?: boolean; uoaIdentity?: UoaSessionIdentity; sourceActor?: AuthorizedActionContext;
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
    select: { id: true },
  })
  if (sources.length === 0) return false
  const actor = await resolveDashboardActor(prisma, input)
  if (!actor) return false
  const context = { prisma, actor, membership: createDashboardMembership(prisma, { authority: {
    teamId: input.teamId, sourceActor: input.sourceActor,
  } }) }
  if (!await context.membership.isTeamMember(actor.userId, input.teamId)) return false
  for (const source of sources) {
    try {
      // Viewing a dashboard releases its results, never the retained source
      // file or the complete dataset. Raw reads use the source's own grant.
      await assertDashboardSourceReadable(context, source.id)
      return true
    } catch (error) {
      if (!(error instanceof DashboardServiceError) || error.httpStatus >= 500) throw error
    }
  }
  return false
}
