import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { visibleUserAlertWhere } from '../src/user-alerts.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('billing alerts stay inside their exact team and live recipient membership', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `billing alert ${suffix}` } })
  const user = await prisma.user.create({
    data: { displayName: 'Member', email: `billing-alert-${suffix}@example.test` },
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id } })
  const project = await prisma.project.create({ data: { name: `Billing ${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `Billing ${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  await prisma.userAlert.create({
    data: {
      billingTeamId: team.id,
      eventKey: `billing-attention:${team.id}:card-expired:${suffix}`,
      kind: 'billing_attention',
      metadata: { kind: 'card_expired' },
      organizationId: organization.id,
      userId: user.id,
    },
  })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined)
    await prisma.$disconnect()
  })

  const where = (teamId: string) => visibleUserAlertWhere({
    organizationId: organization.id,
    teamId,
    userId: user.id,
  })
  assert.equal(await prisma.userAlert.count({ where: where(team.id) }), 1)
  assert.equal(await prisma.userAlert.count({ where: where(randomUUID()) }), 0)
  await prisma.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: user.id } } })
  assert.equal(await prisma.userAlert.count({ where: where(team.id) }), 0)
})

runDatabaseTest('bound billing alerts use current exact-team authority without local membership projections', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const externalOrgId = `uoa-billing-org-${suffix}`
  const externalTeamId = `uoa-billing-team-${suffix}`
  const organization = await prisma.organization.create({ data: { externalOrgId, name: null } })
  const subject = `bound-billing-subject-${suffix}`
  const user = await prisma.user.create({ data: { uoaSub: subject, displayName: null, email: null } })
  await prisma.organizationPrincipal.create({ data: {
    organizationId: organization.id, userId: user.id, uoaSub: subject,
  } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined)
    await prisma.$disconnect()
  })
  const makeTeam = async (externalId: string) => {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: null } })
    const team = await prisma.team.create({ data: {
      externalOrgId, externalTeamId: externalId, name: null, projectId: project.id,
    } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    return team
  }
  const [team, otherTeam] = await Promise.all([
    makeTeam(externalTeamId), makeTeam(`uoa-billing-other-${suffix}`),
  ])
  await prisma.userAlert.createMany({ data: [team, otherTeam].map((billingTeam) => ({
    billingTeamId: billingTeam.id,
    eventKey: `billing-attention:${billingTeam.id}:${suffix}`,
    kind: 'billing_attention' as const,
    metadata: { kind: 'card_expired' },
    organizationId: organization.id,
    userId: user.id,
  })) })
  const authority = {
    kind: 'uoa' as const,
    organizationId: organization.id,
    userId: user.id,
    selectedTeamId: team.id,
    selectedExternalTeamId: externalTeamId,
    externalTeamIds: [externalTeamId],
    localTeamIds: [team.id],
    organizationRole: 'member',
  }
  const where = visibleUserAlertWhere({ organizationId: organization.id, teamId: team.id, userId: user.id,
    currentAuthority: authority })
  assert.equal(await prisma.userAlert.count({ where }), 1,
    'the current bound team can read its billing attention without a TeamMember projection')
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id, userId: user.id } }), 0)
  assert.equal(await prisma.userAlert.count({ where: visibleUserAlertWhere({
    organizationId: organization.id, teamId: team.id, userId: user.id,
    currentAuthority: { ...authority, selectedTeamId: null, selectedExternalTeamId: null },
  }) }), 0, 'revoked current-team authority no longer surfaces the alert')
  assert.equal(await prisma.userAlert.count({ where: visibleUserAlertWhere({
    organizationId: organization.id, teamId: otherTeam.id, userId: user.id,
    currentAuthority: authority,
  }) }), 0, 'a selected-team decision cannot surface another team billing alert')
})
