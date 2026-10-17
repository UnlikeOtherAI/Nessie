import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  setOrganizationMemberDeactivated,
  transferLocalOrganizationOwnership,
  updateOrganizationMemberRole,
} from '../src/services/local-organization-membership.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
type OrganizationIds = {
  organizationId: string
  owner: string
  admin: string
  member: string
  secondOwner: string
}

const withOrganization = async (
  run: (prisma: PrismaClient, ids: OrganizationIds) => Promise<void>,
) => {
  const prisma = new PrismaClient()
  const ids = {
    organizationId: randomUUID(),
    owner: randomUUID(),
    admin: randomUUID(),
    member: randomUUID(),
    secondOwner: randomUUID(),
  }
  const userIds = [ids.owner, ids.admin, ids.member, ids.secondOwner]
  try {
    await prisma.organization.create({ data: { id: ids.organizationId, name: 'Ownership regression' } })
    await prisma.user.createMany({
      data: userIds.map((id) => ({ id, email: `${id}@ownership.test`, displayName: id })),
    })
    await prisma.organizationMember.createMany({ data: [
      { userId: ids.owner, role: 'owner' as const }, { userId: ids.admin, role: 'admin' as const },
      { userId: ids.member, role: 'member' as const }, { userId: ids.secondOwner, role: 'owner' as const },
    ].map((member) => ({ ...member, organizationId: ids.organizationId })) })
    await run(prisma, ids)
  } finally {
    await prisma.auditLog.deleteMany({ where: { organizationId: ids.organizationId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: ids.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.organization.deleteMany({ where: { id: ids.organizationId } })
    await prisma.$disconnect()
  }
}

dbTest('both management roles protect every owner and reserve owner assignment for handover', async () => {
  await withOrganization(async (prisma, ids) => {
    for (const actorUserId of [ids.owner, ids.admin]) {
      for (const userId of [ids.owner, ids.secondOwner]) {
        await assert.rejects(updateOrganizationMemberRole(prisma, {
          actorUserId, organizationId: ids.organizationId, userId, role: 'member',
        }), /OWNER_PROTECTED/)
        await assert.rejects(setOrganizationMemberDeactivated(prisma, {
          actorUserId, organizationId: ids.organizationId, userId, deactivated: true, requestId: 'owner-protection',
        }), /OWNER_PROTECTED/)
      }
      await assert.rejects(updateOrganizationMemberRole(prisma, {
        actorUserId, organizationId: ids.organizationId, userId: ids.member, role: 'owner',
      }), /OWNER_ROLE_RESERVED/)
    }
    await updateOrganizationMemberRole(prisma, {
      actorUserId: ids.admin, organizationId: ids.organizationId, userId: ids.member, role: 'viewer',
    })
    const target = await prisma.organizationMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: ids.organizationId, userId: ids.member } },
    })
    assert.equal(target.role, 'viewer')
  })
})

dbTest('handover atomically promotes its recipient and demotes only the outgoing owner to Admin', async () => {
  await withOrganization(async (prisma, ids) => {
    const input = {
      actorUserId: ids.owner, organizationId: ids.organizationId, userId: ids.member, requestId: 'handover',
    }
    await assert.rejects(
      transferLocalOrganizationOwnership(prisma, { ...input, actorUserId: ids.admin }), /OWNER_REQUIRED/,
    )
    await assert.rejects(
      transferLocalOrganizationOwnership(prisma, { ...input, userId: ids.owner }), /CANNOT_TRANSFER_TO_SELF/,
    )
    await assert.rejects(
      transferLocalOrganizationOwnership(prisma, { ...input, userId: randomUUID() }), /MEMBER_NOT_FOUND/,
    )
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: ids.organizationId, userId: ids.member } },
      data: { deactivatedAt: new Date() },
    })
    await assert.rejects(transferLocalOrganizationOwnership(prisma, input), /MEMBER_INACTIVE/)
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: ids.organizationId, userId: ids.member } },
      data: { deactivatedAt: null },
    })
    await transferLocalOrganizationOwnership(prisma, input)
    const members = await prisma.organizationMember.findMany({ where: { organizationId: ids.organizationId } })
    assert.equal(members.find((m) => m.userId === ids.owner)?.role, 'admin')
    assert.equal(members.find((m) => m.userId === ids.member)?.role, 'owner')
    assert.equal(members.find((m) => m.userId === ids.secondOwner)?.role, 'owner')
    await assert.rejects(transferLocalOrganizationOwnership(prisma, { ...input, userId: ids.admin }), /OWNER_REQUIRED/)
    assert.equal(await prisma.auditLog.count({ where: {
      organizationId: ids.organizationId, action: 'organization.ownership_transferred',
    } }), 1)
  })
})

dbTest('concurrent handovers cannot both use the outgoing owner’s old standing', async () => {
  await withOrganization(async (prisma, ids) => {
    const results = await Promise.allSettled([ids.member, ids.admin].map((userId) =>
      transferLocalOrganizationOwnership(prisma, {
        actorUserId: ids.owner, organizationId: ids.organizationId, userId, requestId: 'concurrent-handover',
      })))
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    const members = await prisma.organizationMember.findMany({ where: { organizationId: ids.organizationId } })
    assert.equal(members.filter((m) => m.role === 'owner' && !m.deactivatedAt).length, 2)
    assert.equal(members.find((m) => m.userId === ids.owner)?.role, 'admin')
  })
})

dbTest('deactivation racing handover cannot leave an inactive new owner', async () => {
  await withOrganization(async (prisma, ids) => {
    const results = await Promise.allSettled([
      transferLocalOrganizationOwnership(prisma, {
        actorUserId: ids.owner, organizationId: ids.organizationId, userId: ids.member,
        requestId: 'handover-race',
      }),
      setOrganizationMemberDeactivated(prisma, {
        actorUserId: ids.admin, organizationId: ids.organizationId, userId: ids.member,
        deactivated: true, requestId: 'deactivate-race',
      }),
    ])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    const target = await prisma.organizationMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: ids.organizationId, userId: ids.member } },
    })
    assert.ok(target.role !== 'owner' || target.deactivatedAt === null)
  })
})

dbTest('stale or deactivated actors and bound organisations cannot use local membership writes', async () => {
  await withOrganization(async (prisma, ids) => {
    const input = {
      actorUserId: ids.owner, organizationId: ids.organizationId, userId: ids.member, requestId: 'fresh-handover',
    }
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: ids.organizationId, userId: ids.owner } },
      data: { deactivatedAt: new Date() },
    })
    await assert.rejects(transferLocalOrganizationOwnership(prisma, input), /ADMIN_REQUIRED/)
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: ids.organizationId, userId: ids.owner } },
      data: { deactivatedAt: null, role: 'member' },
    })
    await assert.rejects(updateOrganizationMemberRole(prisma, { ...input, role: 'admin' }), /ADMIN_REQUIRED/)
    const bound = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
    try {
      assert.equal(await prisma.organizationMember.count({ where: { organizationId: bound.id } }), 0)
      await assert.rejects(transferLocalOrganizationOwnership(prisma, {
        ...input, organizationId: bound.id,
      }), /SSO_MEMBERSHIP_MANAGED/)
    } finally {
      await prisma.organization.delete({ where: { id: bound.id } })
    }
  })
})
