import type { PrismaClient } from '@prisma/client'

/** Create the stable, profile-free attribution anchors used by a local install. */
export const createLocalPrincipals = (prisma: PrismaClient, organizationId: string, userIds: readonly string[]) =>
  prisma.organizationPrincipal.createMany({
    data: userIds.map((userId) => ({ organizationId, userId, uoaSub: null })),
  })
