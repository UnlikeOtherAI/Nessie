import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { ensureTeamPrincipal, UoaSubjectConflictError } from '../src/services/team-principal.js'
import { materializeTeamTargetInTransaction } from '../src/services/team-target.js'
import { UoaUnrecognizedRoleError } from '../src/services/uoa-roles.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('UOA roles are live claims and never local membership or first-person ownership', async () => {
  const prisma = new PrismaClient()
  const externalOrgId = randomUUID()
  const externalTeamId = randomUUID()
  const subject = randomUUID()
  const organization = await prisma.organization.create({ data: { externalOrgId, name: null } })
  const claims = { orgId: externalOrgId, teamIds: [externalTeamId], orgRole: 'admin',
    teamRoles: { [externalTeamId]: 'member' } }
  try {
    const target = await prisma.$transaction(tx => materializeTeamTargetInTransaction(
      tx, organization.id, externalTeamId, claims))
    const input = { ...target, organizationId: organization.id, externalOrgId,
      email: `${randomUUID()}@example.test`, displayName: 'Must not persist', uoaSub: subject }
    await assert.rejects(ensureTeamPrincipal(prisma, { ...input, claims: { teamRoles: {} } }), UoaUnrecognizedRoleError)
    assert.equal(await prisma.user.findUnique({ where: { uoaSub: subject } }), null)
    const principal = await ensureTeamPrincipal(prisma, input)
    assert.equal(principal.orgRole, 'admin')
    const row = await prisma.user.findUniqueOrThrow({ where: { id: principal.id } })
    assert.equal(row.email, null)
    assert.equal(row.displayName, null)
    assert.equal(await prisma.organizationMember.count({ where: { userId: row.id } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { userId: row.id } }), 0)
    assert.equal(await prisma.projectMember.count({ where: { userId: row.id } }), 0)
    const demoted = await ensureTeamPrincipal(prisma, { ...input, claims: { ...target.claims, orgRole: 'member' } })
    assert.equal(demoted.orgRole, 'member')
    assert.equal(demoted.id, row.id)
    assert.equal(await prisma.organizationMember.count({ where: { userId: row.id } }), 0,
      'repeat sign-in cannot recreate membership after canonical cutover')
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { uoaSub: subject } })
    await prisma.$disconnect()
  }
})

databaseTest('direct local principal cannot write into a UOA-bound organization', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const email = `${randomUUID()}@example.test`
  try {
    await assert.rejects(ensureTeamPrincipal(prisma, { organizationId: organization.id, email,
      projectId: randomUUID(), teamId: randomUUID(), channelId: null, teamRole: 'member', claims: {} }),
    UoaSubjectConflictError)
    assert.equal(await prisma.user.findUnique({ where: { email } }), null)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  }
})
