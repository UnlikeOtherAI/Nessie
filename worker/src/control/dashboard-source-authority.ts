import type { PrismaClient } from '@prisma/client'
import { resolveLiveEntitlements } from '@nessie/runtime'

/** An unattended credential fetch retains the source author's live authority. */
export const canRefreshDashboardSource = async (
  prisma: PrismaClient,
  source: { organizationId: string; teamId: string | null; authorityUserId: string | null },
): Promise<boolean> => {
  if (!source.teamId || !source.authorityUserId) return false
  const member = await prisma.organizationMember.findFirst({
    where: { organizationId: source.organizationId, userId: source.authorityUserId, deactivatedAt: null },
    select: { id: true },
  })
  if (!member) return false
  const live = await resolveLiveEntitlements(prisma, {
    organizationId: source.organizationId, userId: source.authorityUserId, allowStoredIdentity: true,
  })
  if (live.kind === 'denied') return false
  if (live.kind === 'uoa') return live.teamIds.includes(source.teamId)
  return await prisma.team.count({ where: {
    id: source.teamId, project: { organizationId: source.organizationId },
    members: { some: { userId: source.authorityUserId } },
  } }) > 0
}
