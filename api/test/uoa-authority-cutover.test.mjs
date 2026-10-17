import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { inventoryUoaAuthority, applyUoaAuthorityCutover } from '../../scripts/uoa-authority-cutover.mjs'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('reviewed UOA cutover is redacted, scope bound, idempotent and preserves product grants', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: 'Private org' } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: `${randomUUID()}@example.test`,
    displayName: 'Private person' } })
  try {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
      externalTeamId: randomUUID(), name: 'Private team' } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'admin' } })
    const grant = await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'admin' } })
    const scope = { organizationIds: [organization.id] }
    const report = await inventoryUoaAuthority(prisma, scope)
    assert.deepEqual(report.conflicts, [])
    assert.equal(JSON.stringify(report).includes('Private'), false)
    assert.equal(JSON.stringify(report).includes(user.email), false)
    assert.equal(report.teamReferences[0].hasRole, true)
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, report.digest), /UOA_READERS_NOT_READY/)
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, '0'.repeat(64), { readerVersion: 1 }), /INVENTORY_CHANGED/)
    const result = await applyUoaAuthorityCutover(prisma, scope, report.digest, { readerVersion: 1 })
    assert.equal(result.counts.projectGrantsPreserved, 1)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).displayName, null)
    assert.equal((await prisma.projectMember.findUniqueOrThrow({ where: { id: grant.id } })).role, 'admin')
    const after = await inventoryUoaAuthority(prisma, scope)
    assert.equal(after.teamReferences[0].hasRole, false)
    assert.deepEqual(after.principals[0].ownedFieldsPresent, [])
    const repeated = await applyUoaAuthorityCutover(prisma, scope, after.digest, { readerVersion: 1 })
    assert.equal(repeated.beforeDigest, repeated.afterDigest)
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: 'not-a-real-credential' } })
    const conflict = await inventoryUoaAuthority(prisma, scope)
    assert.ok(conflict.conflicts.some(row => row.code === 'LOCAL_CREDENTIAL_ON_UOA_PRINCIPAL'))
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, conflict.digest, { readerVersion: 1 }), /INVENTORY_CONFLICTS/)
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
