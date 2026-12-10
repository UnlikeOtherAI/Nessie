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

runDatabaseTest('a missed-call bell follows current room membership without deleting history', async t => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `missed-call visibility ${suffix}` } })
  const user = await prisma.user.create({ data: { displayName: 'Synthetic invitee' } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { name: 'Synthetic calls', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Synthetic calls', projectId: project.id } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const channel = await prisma.channel.create({ data: { label: 'Synthetic private call', slug: `call-${suffix}`,
    organizationId: org.id, projectId: project.id, teamId: team.id, visibility: 'private',
    members: { create: { userId: user.id } } } })
  const call = await prisma.call.create({ data: { channelId: channel.id, startedById: user.id, status: 'missed' } })
  const alert = await prisma.userAlert.create({ data: { organizationId: org.id, userId: user.id,
    channelId: channel.id, callId: call.id, eventKey: `missed-call:${call.id}`, kind: 'call_missed' } })
  const where = visibleUserAlertWhere({ organizationId: org.id, teamId: team.id, userId: user.id })

  assert.deepEqual(await prisma.userAlert.findMany({ where, select: { id: true } }), [{ id: alert.id }])
  await prisma.channelMember.deleteMany({ where: { channelId: channel.id, userId: user.id } })
  assert.deepEqual(await prisma.userAlert.findMany({ where, select: { id: true } }), [])
  assert.ok(await prisma.userAlert.findUnique({ where: { id: alert.id } }))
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

runDatabaseTest('a watched ticket\'s change surfaces for a watcher who may read its project, and only then', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `board watch visibility ${suffix}` } })
  const person = (name: string) => prisma.user.create({
    data: { displayName: name, email: `board-watch-${name.toLowerCase()}-${suffix}@example.com` },
  })
  const [member, admin, outsider] = await Promise.all([person('Member'), person('Admin'), person('Outsider')])
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: member.id, role: 'member' },
    { organizationId: organization.id, userId: admin.id, role: 'admin' },
    { organizationId: organization.id, userId: outsider.id, role: 'member' },
  ] })
  const project = await prisma.project.create({ data: {
    name: `p-${suffix}`, organizationId: organization.id, members: { create: [{ userId: member.id }] },
  } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  const otherProject = await prisma.project.create({ data: { name: `o-${suffix}`, organizationId: organization.id } })
  const otherTeam = await prisma.team.create({ data: { name: `ot-${suffix}`, projectId: otherProject.id } })
  const task = await prisma.task.create({ data: {
    organizationId: organization.id, projectId: project.id, title: 'Watched ticket',
  } })
  await prisma.userAlert.createMany({ data: [member, admin, outsider].map((user) => ({
    eventKey: `board-watch:${task.id}:${user.id}:${suffix}`,
    kind: 'board_ticket_changed' as const,
    organizationId: organization.id,
    projectId: project.id,
    taskId: task.id,
    userId: user.id,
  })) })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [member.id, admin.id, outsider.id] } } })
      .catch(() => undefined)
    await prisma.$disconnect()
  })
  const seen = (userId: string, teamId?: string) => prisma.userAlert.count({
    where: visibleUserAlertWhere({ organizationId: organization.id, userId, ...(teamId ? { teamId } : {}) }),
  })

  // The watcher who is in the project, and an organisation admin, who reads
  // every project; never somebody the project is closed to.
  assert.equal(await seen(member.id), 1)
  assert.equal(await seen(admin.id), 1)
  assert.equal(await seen(outsider.id), 0)
  // Inside the ticket's own team, and in no other.
  assert.equal(await seen(member.id, team.id), 1)
  assert.equal(await seen(member.id, otherTeam.id), 0)
  assert.equal(await seen(admin.id, otherTeam.id), 0)

  // Leaving the project ends it without anything deleting the row.
  await prisma.projectMember.deleteMany({ where: { projectId: project.id, userId: member.id } })
  assert.equal(await seen(member.id), 0)
  // An archived ticket is no longer news to anybody.
  await prisma.task.update({ where: { id: task.id }, data: { archivedAt: new Date() } })
  assert.equal(await seen(admin.id), 0)
})
