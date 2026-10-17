import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { listTeamsForOrganization } from '../src/index.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('bound team labels come from the supplied UOA directory and stay absent on a miss', async (t) => {
  const prisma = new PrismaClient()
  const externalOrgId = `uoa-org-${randomUUID()}`
  const externalTeamId = `uoa-team-${randomUUID()}`
  const organization = await prisma.organization.create({ data: { externalOrgId, name: null } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: null } })
  const team = await prisma.team.create({ data: {
    externalOrgId, externalTeamId, name: null, projectId: project.id,
  } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const localProject = await prisma.project.create({ data: { organizationId: organization.id, name: null } })
  await assert.rejects(prisma.team.create({ data: {
    name: 'Copied local label', projectId: localProject.id,
  } }), /stable UOA team reference/i)
  const mismatchedProject = await prisma.project.create({ data: { organizationId: organization.id, name: null } })
  await assert.rejects(prisma.team.create({ data: {
    externalOrgId: 'different-uoa-org', externalTeamId: 'different-team',
    name: 'Mismatched binding', projectId: mismatchedProject.id,
  } }), /UOA team binding must match its organization/i)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })

  const withDirectory = await listTeamsForOrganization(prisma, {
    externalTeamLabels: new Map([[externalTeamId, 'Live UOA label']]),
    currentUoaMembership: { userId: 'viewer', externalOrgId, externalTeamIds: new Set([externalTeamId]) },
    viewerUserId: 'viewer', organizationId: organization.id, selectedTeamId: team.id,
  })
  assert.equal(withDirectory[0]?.name, 'Live UOA label')
  assert.equal(withDirectory[0]?.memberCount, null)
  assert.equal(withDirectory[0]?.organizationWide, undefined)
  assert.deepEqual(withDirectory.map(({ id }) => id), [team.id])

  const cold = await listTeamsForOrganization(prisma, {
    currentUoaMembership: { userId: 'viewer', externalOrgId, externalTeamIds: new Set([externalTeamId]) },
    viewerUserId: 'viewer', organizationId: organization.id, selectedTeamId: team.id,
  })
  assert.equal(cold[0]?.name, null, 'a missing UOA label never revives a database copy')
  assert.equal(cold[0]?.viewerIsMember, true)
  const unavailable = await listTeamsForOrganization(prisma, {
    organizationId: organization.id, selectedTeamId: team.id,
  })
  assert.deepEqual(unavailable, [])
})
