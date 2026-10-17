import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'

/** Genuine local installs retain membership; product FKs use stable principals. */
export const createLocalBrowserMembers = async (
  prisma: PrismaClient,
  members: { organizationId: string; userId: string; role: 'owner' | 'admin' | 'member' }[],
): Promise<void> => {
  const organizations = await prisma.organization.findMany({
    where: { id: { in: [...new Set(members.map((member) => member.organizationId))] } },
    select: { id: true, externalOrgId: true, ssoProviderKey: true },
  })
  assert.equal(organizations.length, new Set(members.map((member) => member.organizationId)).size)
  for (const organization of organizations) {
    assert.equal(organization.externalOrgId, null, 'this fixture must never seed bound membership')
    assert.equal(organization.ssoProviderKey, null, 'this fixture requires a local organization')
  }
  await prisma.$transaction(async (tx) => {
    await tx.organizationPrincipal.createMany({
      data: members.map(({ organizationId, userId }) => ({ organizationId, userId })),
    })
    await tx.organizationMember.createMany({ data: members })
  })
}
