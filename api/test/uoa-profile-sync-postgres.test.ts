import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { resolveUoaTeamContext } from '../src/services/team-context.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('a verified UOA login keeps a stable reference and never stores claimed profile fields', async t => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const externalOrgId = `uoa-org-profile-${suffix}`
  const externalTeamId = `uoa-team-profile-${suffix}`
  const uoaSub = `uoa-sub-profile-${suffix}`
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { externalOrgId } })
    await prisma.user.deleteMany({ where: { uoaSub } })
    await prisma.$disconnect()
  })
  const team = { activeOrgId: externalOrgId, activeTeamId: externalTeamId, orgRole: 'member',
    teamIds: [externalTeamId], teamRoles: { [externalTeamId]: 'member' } }
  const input = { email: `profile-${suffix}@example.com`, uoaSub, uoaTokenVersion: 1, team }
  const first = await resolveUoaTeamContext(prisma, input)
  assert.ok(first)
  assert.equal((await prisma.organization.findUnique({ where: { externalOrgId } }))?.id, first.organizationId)
  const renamed = await resolveUoaTeamContext(prisma, { ...input,
    displayName: 'Claimed name', avatarUrl: 'https://uoa.test/claimed.png' })
  assert.equal(renamed?.userId, first.userId)
  const reference = await prisma.user.findUniqueOrThrow({ where: { id: first.userId },
    select: { uoaSub: true, email: true, displayName: true, avatarUrl: true, passwordHash: true } })
  assert.deepEqual(reference, { uoaSub, email: null, displayName: null, avatarUrl: null, passwordHash: null })
  assert.equal(await prisma.user.count({ where: { uoaSub } }), 1)
  assert.equal(await prisma.organizationMember.count({ where: { userId: first.userId } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { userId: first.userId } }), 0)
  assert.equal(await prisma.projectMember.count({ where: { userId: first.userId } }), 0)
})
