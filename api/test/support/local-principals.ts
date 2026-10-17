import type { PrismaClient } from '@prisma/client'

/**
 * Creates stable local attribution rows for fixture-owned product records.
 * These principals do not grant organization or team access.
 */
export const seedLocalOrganizationPrincipals = async (
  prisma: Pick<PrismaClient, 'organization' | 'organizationPrincipal'>,
  organizationId: string,
  userIds: readonly string[],
): Promise<void> => {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { externalOrgId: true },
  })
  if (!organization || organization.externalOrgId !== null) {
    throw new Error('Local attribution principals require an unbound organization.')
  }
  const uniqueUserIds = [...new Set(userIds)]
  if (uniqueUserIds.length === 0) return
  await prisma.organizationPrincipal.createMany({
    data: uniqueUserIds.map((userId) => ({ organizationId, userId, uoaSub: null })),
    skipDuplicates: true,
  })
}
