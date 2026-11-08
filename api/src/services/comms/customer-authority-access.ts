import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { visibleCommsTeamIds } from './access.js'
import { ensureDeepCrmTeamLink, type CustomerAuthorityTransactionGuard } from './deepcrm-team-link.js'

/** Resolve CRM authority from live team entitlement, not session team claims. */
export const listVisibleCustomerAuthorities = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
) => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  if (teamIds.length === 0) return []
  await Promise.all(teamIds.map((teamId) => ensureDeepCrmTeamLink(prisma, actor, teamId)))
  return prisma.commsCrmAuthority.findMany({
    where: {
      organizationId: actor.tenant.organizationId,
      teamId: { in: teamIds },
    },
    orderBy: [{ teamId: 'asc' }],
  })
}

export const loadVisibleCustomerAuthority = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamId: string,
  guard?: CustomerAuthorityTransactionGuard,
) => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  if (!teamIds.includes(teamId)) return null
  return ensureDeepCrmTeamLink(prisma, actor, teamId, guard)
}
