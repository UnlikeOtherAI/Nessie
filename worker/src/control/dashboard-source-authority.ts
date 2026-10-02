import type { PrismaClient } from '@prisma/client'
import { resolveLiveEntitlements } from '@nessie/runtime'
import { isAdminRole } from '@nessie/schemas'

/** An unattended credential fetch retains the source author's live authority. */
export const canRefreshDashboardSource = async (
  prisma: PrismaClient,
  source: { organizationId: string; teamId: string | null; authorityUserId: string | null },
): Promise<boolean> => {
  if (!source.teamId || !source.authorityUserId) return false
  const member = await prisma.organizationMember.findFirst({
    where: { organizationId: source.organizationId, userId: source.authorityUserId, deactivatedAt: null },
    select: { role: true },
  })
  if (!member) return false
  const live = await resolveLiveEntitlements(prisma, {
    organizationId: source.organizationId, userId: source.authorityUserId, allowStoredIdentity: true,
  })
  if (live.kind === 'denied') return false
  if (live.kind === 'uoa') return isAdminRole(live.organizationRole) && live.teamIds.includes(source.teamId)
  return isAdminRole(member.role) && await prisma.team.count({ where: {
    id: source.teamId, project: { organizationId: source.organizationId },
    members: { some: { userId: source.authorityUserId } },
  } }) > 0
}
