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
