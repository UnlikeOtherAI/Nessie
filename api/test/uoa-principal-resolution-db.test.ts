import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { resolveLocalUserIdsByUoaSub } from '@nessie/team-admin'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('UOA subject resolution uses only an organization-scoped stable principal', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const otherOrganizationId = randomUUID()
  const userId = randomUUID()
  const subject = `uoa-sub-${randomUUID()}`

  try {
    await prisma.organization.createMany({
      data: [
        {
          id: organizationId,
          externalOrgId: `uoa-org-${randomUUID()}`,
          name: null,
        },
        {
          id: otherOrganizationId,
          externalOrgId: `uoa-org-${randomUUID()}`,
          name: null,
        },
      ],
    })
    await prisma.user.create({
      data: { id: userId, displayName: null, email: null, uoaSub: subject },
    })
    await prisma.organizationPrincipal.create({
      data: { organizationId: otherOrganizationId, userId, uoaSub: subject },
    })

    assert.equal(
      (await resolveLocalUserIdsByUoaSub(prisma, organizationId, [subject])).get(subject),
      undefined,
      'a stable subject anchored in another tenant never resolves here',
    )
    assert.equal(
      (await resolveLocalUserIdsByUoaSub(prisma, otherOrganizationId, [subject])).get(subject),
      userId,
      'the stable principal resolves only inside its own organization',
    )
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, otherOrganizationId] } } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
