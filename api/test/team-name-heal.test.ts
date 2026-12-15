import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { ensureUoaPrincipalReference } from '@nessie/runtime'
import { materializeTeamTargetInTransaction } from '../src/services/team-target.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('UOA team references never copy hierarchy labels or overwrite product projects and grants', async () => {
  const prisma = new PrismaClient()
  const externalOrgId = `uoa-reference-org-${randomUUID()}`
  const externalTeamId = `uoa-reference-team-${randomUUID()}`
  const subject = `uoa-reference-person-${randomUUID()}`
  const organization = await prisma.organization.create({ data: { externalOrgId, name: null } })
  try {
    const claims = { orgId: externalOrgId, teamIds: [externalTeamId], orgRole: 'member',
      teamRoles: { [externalTeamId]: 'member' } }
    const first = await prisma.$transaction(tx => materializeTeamTargetInTransaction(
      tx, organization.id, externalTeamId, claims))
    const person = await ensureUoaPrincipalReference(prisma, subject)
    await prisma.project.update({ where: { id: first.projectId }, data: { name: 'Product research' } })
    await prisma.projectMember.create({ data: { projectId: first.projectId, userId: person.id, role: 'admin' } })
    await prisma.channelMember.create({ data: { channelId: first.channelId!, userId: person.id } })
    const again = await prisma.$transaction(tx => materializeTeamTargetInTransaction(
      tx, organization.id, externalTeamId, claims))
    assert.equal(again.teamId, first.teamId)
    assert.equal((await prisma.team.findUniqueOrThrow({ where: { id: first.teamId } })).name, null)
    assert.equal((await prisma.project.findUniqueOrThrow({ where: { id: first.projectId } })).name, 'Product research')
    assert.equal((await prisma.projectMember.findUniqueOrThrow({ where: {
      projectId_userId: { projectId: first.projectId, userId: person.id } } })).role, 'admin')
    assert.ok(await prisma.channelMember.findUnique({ where: {
      channelId_userId: { channelId: first.channelId!, userId: person.id } } }))
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { uoaSub: subject } })
    await prisma.$disconnect()
  }
})
