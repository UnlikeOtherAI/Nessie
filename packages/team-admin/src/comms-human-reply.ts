import type { Prisma } from '@prisma/client'

/** The caller has already verified this person's selected-team membership.
 * Only an explicit audience changes the original grant and assignment rules. */
export const commsHumanResponderWhere = (userId: string, allowAssignedLegacy =
  true): Prisma.CommsEndpointWhereInput => ({
  OR: [
    { audience: 'team' },
    { audience: 'personal', personalOwnerUserId: userId },
    ...(allowAssignedLegacy ? [{ audience: null, grants: { some: { userId } } }] : []),
  ],
})

/** Called under the endpoint lock immediately before provider dispatch. */
export const humanMayDispatchReply = async (db: Prisma.TransactionClient, endpointId: string,
  userId: string, assignedUserId: string | null): Promise<boolean> =>
  await db.commsEndpoint.count({ where: { id: endpointId, status: 'active',
    ...commsHumanResponderWhere(userId, assignedUserId === userId) } }) === 1
