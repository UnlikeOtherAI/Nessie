import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { visibleUserAlertWhere } from '../src/user-alerts.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('team invitation alerts disappear when the recipient is deactivated', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({
    data: { name: `invite visibility ${suffix}` },
  })
  const user = await prisma.user.create({
    data: {
      displayName: 'Invitee',
      email: `invite-visibility-${suffix}@example.com`,
    },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, userId: user.id },
  })
  await prisma.userAlert.create({
    data: {
      eventKey: `team-invite:${suffix}`,
      kind: 'team_invitation',
      metadata: {
        inviteId: `invite-${suffix}`,
        organizationId: `uoa-org-${suffix}`,
        teamId: `uoa-team-${suffix}`,
        teamName: 'Engineering',
      },
      organizationId: organization.id,
      userId: user.id,
    },
  })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined)
    await prisma.$disconnect()
  })

  const where = visibleUserAlertWhere({
    organizationId: organization.id,
    userId: user.id,
  })
  assert.equal(await prisma.userAlert.count({ where }), 1)

  await prisma.organizationMember.update({
    where: {
      organizationId_userId: {
        organizationId: organization.id,
        userId: user.id,
      },
    },
    data: { deactivatedAt: new Date() },
  })
  assert.equal(await prisma.userAlert.count({ where }), 0)
})

runDatabaseTest('a verified bound alert reader does not require a mirrored organization member', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const externalOrgId = `uoa-alert-org-${suffix}`
  const externalTeamId = `uoa-alert-team-${suffix}`
  const organization = await prisma.organization.create({
    data: { externalOrgId, name: `bound alert ${suffix}` },
  })
  const user = await prisma.user.create({
    data: { displayName: 'Bound invitee', email: `bound-alert-${suffix}@example.test` },
  })
  const project = await prisma.project.create({ data: { name: `anchor ${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({
    data: { externalOrgId, externalTeamId, name: null, projectId: project.id },
  })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.userAlert.create({
    data: {
      eventKey: `team-invite:${suffix}`,
      kind: 'team_invitation',
      metadata: { inviteId: `invite-${suffix}`, organizationId: externalOrgId, teamId: externalTeamId },
      organizationId: organization.id,
      userId: user.id,
    },
  })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined)
    await prisma.$disconnect()
  })

  const input = {
    organizationId: organization.id,
    teamId: team.id,
    userId: user.id,
    currentAuthority: {
      kind: 'uoa' as const,
      organizationId: organization.id,
      userId: user.id,
      selectedTeamId: team.id,
      selectedExternalTeamId: externalTeamId,
      teamIds: [externalTeamId],
      localTeamIds: [team.id],
      organizationRole: 'member',
    },
  }
  assert.equal(await prisma.organizationMember.count({
    where: { organizationId: organization.id, userId: user.id },
  }), 0)
  assert.equal(await prisma.userAlert.count({ where: visibleUserAlertWhere(input) }), 1)
  assert.equal(await prisma.userAlert.count({ where: visibleUserAlertWhere({ ...input,
    currentAuthority: { ...input.currentAuthority, selectedTeamId: randomUUID() },
  }) }), 0, 'a live decision from another selected team cannot be reused')
})

runDatabaseTest('local inference health remains private to the current host custodian', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `local alert visibility ${suffix}` } })
  const [custodian, other] = await Promise.all([
    prisma.user.create({ data: { displayName: 'Custodian', email: `local-alert-owner-${suffix}@example.com` } }),
    prisma.user.create({ data: { displayName: 'Other', email: `local-alert-other-${suffix}@example.com` } }),
  ])
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: custodian.id },
    { organizationId: organization.id, userId: other.id },
  ] })
  const host = await prisma.localInferenceHost.create({
    data: {
      custodianUserId: custodian.id,
      displayLabel: 'Private executor',
      executorId: randomUUID(),
      healthReason: 'ollama_unreachable',
      organizationId: organization.id,
      transport: 'executor',
    },
  })
  await prisma.userAlert.create({
    data: {
      eventKey: `local-inference-health:${host.id}:1`,
      kind: 'local_inference_health',
      localInferenceHostId: host.id,
      organizationId: organization.id,
      userId: custodian.id,
    },
  })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [custodian.id, other.id] } } }).catch(() => undefined)
    await prisma.$disconnect()
  })

  assert.equal(await prisma.userAlert.count({ where: visibleUserAlertWhere({
    organizationId: organization.id, userId: custodian.id,
  }) }), 1)
  assert.equal(await prisma.userAlert.count({ where: visibleUserAlertWhere({
    organizationId: organization.id, userId: other.id,
  }) }), 0)

  await prisma.localInferenceHost.update({ where: { id: host.id }, data: { healthReason: null } })
  assert.equal(await prisma.userAlert.count({ where: visibleUserAlertWhere({
    organizationId: organization.id, userId: custodian.id,
  }) }), 0, 'a repair removes the attention row without a separate delete')
})

runDatabaseTest('a budget alert surfaces for live owners/admins, and goes on demotion or with its marker', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `budget alert visibility ${suffix}` } })
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `budget-alert-owner-${suffix}@example.com` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: owner.id },
  })
  const marker = await prisma.budgetAlert.create({
    data: {
      kind: 'threshold',
      organizationId: organization.id,
      percentUsed: 85,
      period: 'monthly',
      periodStart: new Date('2026-09-01T00:00:00Z'),
      scopeId: organization.id,
      scopeType: 'organization',
    },
  })
  await prisma.userAlert.create({
    data: {
      budgetAlertId: marker.id,
      eventKey: `budget-alert:organization:${organization.id}:2026-09-01T00:00:00.000Z:threshold`,
      kind: 'budget_alert',
      organizationId: organization.id,
      userId: owner.id,
    },
  })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: owner.id } }).catch(() => undefined)
    await prisma.$disconnect()
  })
  const where = visibleUserAlertWhere({ organizationId: organization.id, userId: owner.id })
  const membership = { organizationId_userId: { organizationId: organization.id, userId: owner.id } }

  assert.equal(await prisma.userAlert.count({ where }), 1)

  // Owners and admins keep the same doorway; demotion to member removes it.
  await prisma.organizationMember.update({ where: membership, data: { role: 'admin' } })
  assert.equal(await prisma.userAlert.count({ where }), 1)
  await prisma.organizationMember.update({ where: membership, data: { role: 'member' } })
  assert.equal(await prisma.userAlert.count({ where }), 0)
  await prisma.organizationMember.update({ where: membership, data: { role: 'owner' } })
  assert.equal(await prisma.userAlert.count({ where }), 1)

  await prisma.budgetAlert.delete({ where: { id: marker.id } })
  assert.equal(await prisma.userAlert.count({ where: { organizationId: organization.id, userId: owner.id } }), 0)
})

runDatabaseTest('DeepCRM alerts surface to live owners/admins while the team still needs them', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `deepcrm alert visibility ${suffix}` } })
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `deepcrm-alert-owner-${suffix}@example.com` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: owner.id },
  })
  const project = await prisma.project.create({ data: { name: 'Sales', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Sales', projectId: project.id } })
  const sync = (health: string) => ({
    authority: 'comms_crm_authority',
    sync: { health, healthReason: health === 'ok' ? null : 'uoa_refused', healthRevision: 1 },
  })
  const enablement = await prisma.productTeamEnablement.create({
    data: {
      enabled: true,
      metadata: sync('needs_reauthorization'),
      organizationId: organization.id,
      productSlug: 'deep-crm',
      teamId: team.id,
    },
  })
  await prisma.userAlert.createMany({ data: [
    {
      eventKey: `deep-crm-tools-changed:${team.id}:build-2`,
      kind: 'deep_crm_tools_changed',
      organizationId: organization.id,
      productTeamEnablementId: enablement.id,
      userId: owner.id,
    },
    {
      eventKey: `deep-crm-sync:${team.id}:1`,
      kind: 'deep_crm_sync_health',
      organizationId: organization.id,
      productTeamEnablementId: enablement.id,
      userId: owner.id,
    },
  ] })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: owner.id } }).catch(() => undefined)
    await prisma.$disconnect()
  })
  const where = visibleUserAlertWhere({ organizationId: organization.id, userId: owner.id })
  const visibleKinds = async () =>
    (await prisma.userAlert.findMany({ where, select: { kind: true } })).map((row) => row.kind).sort()
  const membership = { organizationId_userId: { organizationId: organization.id, userId: owner.id } }

  assert.deepEqual(await visibleKinds(), ['deep_crm_sync_health', 'deep_crm_tools_changed'])

  // Sync as me repaired it: the sync alert stops surfacing, the grant one stays.
  await prisma.productTeamEnablement.update({ where: { id: enablement.id }, data: { metadata: sync('ok') } })
  assert.deepEqual(await visibleKinds(), ['deep_crm_tools_changed'])

  // An admin can grant explicit tools too; a demoted member loses the doorway.
  await prisma.organizationMember.update({ where: membership, data: { role: 'admin' } })
  assert.deepEqual(await visibleKinds(), ['deep_crm_tools_changed'])
  await prisma.organizationMember.update({ where: membership, data: { role: 'member' } })
  assert.deepEqual(await visibleKinds(), [])
  await prisma.organizationMember.update({ where: membership, data: { role: 'owner' } })

  // The team left DeepCRM: there is nothing to grant any more.
  await prisma.productTeamEnablement.update({ where: { id: enablement.id }, data: { enabled: false } })
  assert.deepEqual(await visibleKinds(), [])

  await prisma.team.delete({ where: { id: team.id } })
  assert.equal(await prisma.userAlert.count({ where: { organizationId: organization.id, userId: owner.id } }), 0)
})
