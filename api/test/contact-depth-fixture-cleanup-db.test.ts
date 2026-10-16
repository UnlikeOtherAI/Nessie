import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  cleanupContactDepthFixture,
} from '../../admin/e2e/interface-performance/scenarios/perf-09/contact-depth-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('contact measurement cleanup removes only its allocated owner and refuses mismatched anchors or live work',
  async () => {
  const prisma = new PrismaClient()
  const owner = { organizationId: randomUUID(), projectId: randomUUID(), teamId: randomUUID() }
  const other = { organizationId: randomUUID(), projectId: randomUUID(), teamId: randomUUID() }
  const identityId = randomUUID(), contactId = randomUUID()
  const otherIdentityId = randomUUID(), otherContactId = randomUUID()
  const jobId = randomUUID()
  const seed = async (scope: typeof owner, contact: string, identity: string) => {
    await prisma.organization.create({ data: { id: scope.organizationId, name: 'Contact cleanup fixture' } })
    await prisma.project.create({ data: {
      id: scope.projectId, organizationId: scope.organizationId, name: 'Fixture',
    } })
    await prisma.team.create({ data: { id: scope.teamId, projectId: scope.projectId, name: 'Fixture' } })
    await prisma.project.update({ where: { id: scope.projectId }, data: { teamId: scope.teamId } })
    await prisma.commsContact.create({ data: {
      id: contact, organizationId: scope.organizationId, teamId: scope.teamId,
    } })
    await prisma.commsContactIdentity.create({ data: { id: identity, contactId: contact,
      organizationId: scope.organizationId, teamId: scope.teamId,
      provider: 'email', senderKey: `${identity}@fixture.invalid`, senderLabel: null,
      firstSeenAt: new Date('2026-10-16T09:00:00Z'), lastSeenAt: new Date('2026-10-16T09:00:00Z'),
    } })
  }
  try {
    await seed(owner, contactId, identityId)
    await seed(other, otherContactId, otherIdentityId)
    const retained = await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: otherIdentityId } })
    await assert.rejects(cleanupContactDepthFixture(prisma, { ...owner, projectId: other.projectId }), /anchors/)
    assert.ok(await prisma.commsContactIdentity.findUnique({ where: { id: identityId } }))
    await prisma.queueJob.create({ data: { id: jobId, topic: 'perf09.cleanup-fixture',
      payload: { organizationId: owner.organizationId }, status: 'pending' } })
    await assert.rejects(cleanupContactDepthFixture(prisma, owner), /live work/)
    assert.ok(await prisma.commsContactIdentity.findUnique({ where: { id: identityId } }))
    // This unconsumed test-topic row is owned by this regression, not product work.
    await prisma.queueJob.delete({ where: { id: jobId } })
    assert.deepEqual(await cleanupContactDepthFixture(prisma, owner), { success: true, deletedOrganizations: 1 })
    assert.equal(await prisma.organization.findUnique({ where: { id: owner.organizationId } }), null)
    assert.equal(await prisma.project.findUnique({ where: { id: owner.projectId } }), null)
    assert.equal(await prisma.team.findUnique({ where: { id: owner.teamId } }), null)
    assert.equal(await prisma.commsContact.findUnique({ where: { id: contactId } }), null)
    assert.equal(await prisma.commsContactIdentity.findUnique({ where: { id: identityId } }), null)
    assert.deepEqual(await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: otherIdentityId } }), retained)
    assert.ok(await prisma.project.findUnique({ where: { id: other.projectId } }))
    assert.ok(await prisma.team.findUnique({ where: { id: other.teamId } }))
    assert.deepEqual(await cleanupContactDepthFixture(prisma, owner), { success: true, deletedOrganizations: 0 })
  } finally {
    await prisma.queueJob.deleteMany({ where: { id: jobId } })
    await prisma.organization.deleteMany({ where: { id: { in: [owner.organizationId, other.organizationId] } } })
    await prisma.$disconnect()
  }
})
