import type { Prisma } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, retireOriginalNotificationEndpoint } from '@nessie/runtime'

/** Bound one tenant/user's browser-enrollment fan-out without touching another tenant. */
export const MAX_WEB_PUSH_SUBSCRIPTIONS_PER_USER = 20

export const trimWebPushSubscriptionCap = async (
  prisma: Prisma.TransactionClient,
  scope: { organizationId: string; userId: string },
): Promise<void> => {
  const original = await freshTeamAuthority()
  if (original.scope.authorityKind !== 'human_session' || original.scope.principalKind !== 'user'
    || original.scope.organizationId !== scope.organizationId || original.scope.principalId !== scope.userId) {
    throw new TeamScopeError('The original browser enrollment owner is required.')
  }
  const count = await prisma.webPushSubscription.count({ where: scope })
  if (count <= MAX_WEB_PUSH_SUBSCRIPTIONS_PER_USER) return

  const stale = await prisma.webPushSubscription.findMany({
    where: scope,
    orderBy: { lastSeenAt: 'asc' },
    take: count - MAX_WEB_PUSH_SUBSCRIPTIONS_PER_USER,
    select: { id: true },
  })
  for (const row of stale) {
    await retireOriginalNotificationEndpoint(prisma, { endpointKind: 'web', endpointId: row.id })
  }
  await original.refresh()
}
