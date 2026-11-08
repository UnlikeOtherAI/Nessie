import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { visibleUserAlertWhere } from '../src/user-alerts.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('legacy team billing notices remain stored without being presented as organisation facts', async (t) => {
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
  assert.equal(await prisma.userAlert.count({ where: where(team.id) }), 0)
  assert.equal(await prisma.userAlert.count({ where: where(randomUUID()) }), 0)
  await prisma.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: user.id } } })
  assert.equal(await prisma.userAlert.count({ where: where(team.id) }), 0)
})

runDatabaseTest('org funding requests use fresh billing authority across teams without exposing team alerts', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: {
    name: `org billing ${suffix}`, externalOrgId: `uoa-org-${suffix}`,
  } })
  const user = await prisma.user.create({ data: { uoaSub: `uoa-reader-${suffix}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const teams = []
  for (const name of ['actor', 'requester']) {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name } })
    const team = await prisma.team.create({ data: { projectId: project.id, name } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    teams.push(team)
  }
  const [actorTeam, requesterTeam] = teams
  assert.ok(actorTeam && requesterTeam)
  for (const kind of ['billing_funding_request', 'billing_attention'] as const) {
    await prisma.userAlert.create({ data: {
      organizationId: organization.id, userId: user.id, billingTeamId: requesterTeam.id,
      kind, eventKey: `${kind}:${suffix}`, ...(kind === 'billing_attention' ? { metadata: { kind: 'low_credits' } } : {}),
    } })
  }
  const scopeKey = 'a'.repeat(64)
  await prisma.userAlert.create({ data: { organizationId: organization.id, userId: user.id,
    kind: 'billing_attention', eventKey: 'org-attention:' + suffix, billingTeamId: null,
    metadata: { kind: 'low_credits', financial_scope: 'organisation', scope_key: scopeKey },
  } })
  // This is the visibility-query seam: current UOA admission/capability is explicit
  // test input, not a local membership row or a claim to have exercised the issuer.
  const currentAuthority = { organizationId: organization.id, userId: user.id,
    teamId: actorTeam.id, organizationRole: 'member', billingManager: true, billingScopeKey: scopeKey }
  const visible = (billingManager: boolean) => visibleUserAlertWhere({
    organizationId: organization.id, userId: user.id, teamId: actorTeam.id,
    currentAuthority: { ...currentAuthority, billingManager },
  })
  const alerts = await prisma.userAlert.findMany({ where: visible(true), select: { kind: true } })
  assert.deepEqual(alerts.map(({ kind }) => kind).sort(), ['billing_attention', 'billing_funding_request'])
  assert.equal(await prisma.userAlert.count({ where: visible(false) }), 0)
  assert.equal(await prisma.userAlert.count({ where: visibleUserAlertWhere({
    organizationId: organization.id, userId: user.id, teamId: actorTeam.id,
    currentAuthority: { ...currentAuthority, billingScopeKey: 'b'.repeat(64) },
  }) }), 1, 'a changed mode hides old financial attention but not a nonfinancial request')
  assert.equal(await prisma.userAlert.count({ where: visibleUserAlertWhere({
    organizationId: organization.id, userId: user.id, teamId: actorTeam.id,
    currentAuthority: { ...currentAuthority, organizationId: randomUUID() },
  }) }), 0)
})
