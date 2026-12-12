import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { inventoryLegacyUoaTeam, applyLegacyUoaTeamMigration } from '../../scripts/uoa-legacy-team-migration.mjs'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const setup = async () => {
  const db = new PrismaClient()
  const fixture = await db.$transaction(async db => {
  const organization = await db.organization.create({ data: { externalOrgId: randomUUID(), name: 'Private hierarchy' } })
  const user = await db.user.create({ data: { uoaSub: randomUUID() } })
  const project = await db.project.create({ data: { organizationId: organization.id, name: 'Product space' } })
  const target = await db.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID() } })
  await db.project.update({ where: { id: project.id }, data: { teamId: target.id } })
  const legacy = await db.team.create({ data: { projectId: project.id, name: 'Private legacy name' } })
  const legacyMember = await db.teamMember.create({ data: { teamId: legacy.id, userId: user.id } })
  const projectGrant = await db.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'admin' } })
  const channel = await db.channel.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: legacy.id, label: 'Private room', slug: `fixture-${randomUUID()}`, type: 'standard', topic: 'Private topic' } })
  const channelGrant = await db.channelMember.create({ data: { channelId: channel.id, userId: user.id,
    role: 'admin', muted: true } })
  const thread = await db.thread.create({ data: { channelId: channel.id } })
  const scope = { organizationId: organization.id, legacyTeamId: legacy.id, targetTeamId: target.id,
    externalOrgId: organization.externalOrgId, externalTeamId: target.externalTeamId }
  return { organization, user, project, target, legacy, legacyMember, projectGrant, channel, channelGrant, thread, scope }
  })
  const { organization, user } = fixture
  const cleanup = async () => {
    await db.queueJob.deleteMany({ where: { topic: `legacy-team-fixture-${organization.id}` } })
    await db.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
    await db.organization.delete({ where: { id: organization.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.$disconnect()
  }
  return { db, ...fixture, cleanup }
}

databaseTest('reviewed orphan retirement preserves channel/thread IDs, product grants and content bytes', async () => {
  const f = await setup()
  try {
    const report = await inventoryLegacyUoaTeam(f.db, f.scope)
    assert.deepEqual(report.conflicts, [])
    const output = JSON.stringify(report)
    for (const value of ['Private hierarchy', 'Private legacy name', 'Private room', 'Private topic']) {
      assert.equal(output.includes(value), false)
    }
    const result = await applyLegacyUoaTeamMigration(f.db, f.scope, report.digest)
    assert.deepEqual(result.movedChannelIds, [f.channel.id])
    assert.equal(await f.db.team.findUnique({ where: { id: f.legacy.id } }), null)
    assert.equal(await f.db.teamMember.count({ where: { teamId: f.target.id } }), 0)
    assert.equal(await f.db.teamMember.findUnique({ where: { id: f.legacyMember.id } }), null)
    const moved = await f.db.channel.findUniqueOrThrow({ where: { id: f.channel.id } })
    assert.deepEqual(moved, { ...f.channel, teamId: f.target.id })
    assert.deepEqual(await f.db.channelMember.findUnique({ where: { id: f.channelGrant.id } }), f.channelGrant)
    assert.deepEqual(await f.db.projectMember.findUnique({ where: { id: f.projectGrant.id } }), f.projectGrant)
    assert.deepEqual(await f.db.thread.findUnique({ where: { id: f.thread.id } }), f.thread)
    assert.equal((await f.db.team.findUniqueOrThrow({ where: { id: f.target.id } })).externalTeamId, f.target.externalTeamId)
  } finally { await f.cleanup() }
})

databaseTest('wrong UOA mapping, foreign org and non-owning target never mutate the legacy team', async () => {
  const f = await setup()
  try {
    for (const scope of [{ ...f.scope, externalTeamId: randomUUID() },
      { ...f.scope, externalOrgId: randomUUID() }, { ...f.scope, organizationId: randomUUID() }]) {
      const report = await inventoryLegacyUoaTeam(f.db, scope)
      assert.ok(report.conflicts.length > 0)
      await assert.rejects(applyLegacyUoaTeamMigration(f.db, scope, report.digest), /MAPPING_CONFLICT/)
    }
    await f.db.project.update({ where: { id: f.project.id }, data: { teamId: f.legacy.id } })
    const report = await inventoryLegacyUoaTeam(f.db, f.scope)
    assert.ok(report.conflicts.some(row => row.code === 'ANCHOR_PROJECT_OWNER_MISMATCH'))
    assert.ok(await f.db.team.findUnique({ where: { id: f.legacy.id } }))
    assert.equal((await f.db.channel.findUniqueOrThrow({ where: { id: f.channel.id } })).teamId, f.legacy.id)
  } finally { await f.cleanup() }
})

databaseTest('content or grant changes after review invalidate apply and preserve all rows', async () => {
  const f = await setup()
  try {
    const reviewed = await inventoryLegacyUoaTeam(f.db, f.scope)
    await f.db.channelMember.update({ where: { id: f.channelGrant.id }, data: { muted: false } })
    await assert.rejects(applyLegacyUoaTeamMigration(f.db, f.scope, reviewed.digest), /INVENTORY_CHANGED/)
    const next = await inventoryLegacyUoaTeam(f.db, f.scope)
    const message = await f.db.message.create({ data: { threadId: f.thread.id, role: 'user', content: 'Private content' } })
    await assert.rejects(applyLegacyUoaTeamMigration(f.db, f.scope, next.digest), /INVENTORY_CHANGED/)
    const blocked = await inventoryLegacyUoaTeam(f.db, f.scope)
    assert.ok(blocked.conflicts.some(row => row.code === 'NONEMPTY_CHANNEL_THREAD'))
    await assert.rejects(applyLegacyUoaTeamMigration(f.db, f.scope, blocked.digest), /MAPPING_CONFLICT/)
    assert.equal((await f.db.message.findUniqueOrThrow({ where: { id: message.id } })).content, 'Private content')
    assert.ok(await f.db.team.findUnique({ where: { id: f.legacy.id } }))
  } finally { await f.cleanup() }
})

databaseTest('unsupported structured references and immutable queued originals block retirement', async () => {
  const f = await setup()
  try {
    const dependent = await f.db.project.create({ data: { organizationId: f.organization.id,
      name: 'Other owned project', teamId: f.legacy.id } })
    const structured = await inventoryLegacyUoaTeam(f.db, f.scope)
    assert.ok(structured.conflicts.some(row => row.code === 'UNSUPPORTED_TEAM_REFERENCE'))
    await f.db.project.delete({ where: { id: dependent.id } })
    const original = { actor: { actorType: 'user', actorId: f.user.id },
      tenant: { organizationId: f.organization.id, teamId: f.legacy.id },
      actionContext: { requestId: 'original', uoaIdentity: { assuranceCredentialId: randomUUID() } } }
    const job = await f.db.queueJob.create({ data: { topic: `legacy-team-fixture-${f.organization.id}`,
      status: 'completed', payload: { organizationId: f.organization.id, sourceActor: original, privateText: 'Private queued body' } } })
    const queued = await inventoryLegacyUoaTeam(f.db, f.scope)
    assert.ok(queued.conflicts.some(row => row.code === 'QUEUED_TEAM_REFERENCE' && row.id === job.id))
    assert.equal(JSON.stringify(queued).includes('Private queued body'), false)
    await assert.rejects(applyLegacyUoaTeamMigration(f.db, f.scope, queued.digest), /MAPPING_CONFLICT/)
    assert.deepEqual(await f.db.queueJob.findUnique({ where: { id: job.id } }), job)
    await f.db.queueJob.delete({ where: { id: job.id } })
    await f.db.channel.update({ where: { id: f.channel.id }, data: { decisionPolicyAuthorizer: original } })
    const saved = await inventoryLegacyUoaTeam(f.db, f.scope)
    assert.ok(saved.conflicts.some(row => row.code === 'SAVED_SCOPED_TEAM_REFERENCE'))
    assert.equal(JSON.stringify(saved).includes('assuranceCredentialId'), false)
  } finally { await f.cleanup() }
})

databaseTest('a local-only membership and a nonstandard channel cannot be discarded', async () => {
  const f = await setup()
  const local = await f.db.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Private local person' } })
  try {
    await f.db.teamMember.create({ data: { teamId: f.legacy.id, userId: local.id } })
    await f.db.channel.update({ where: { id: f.channel.id }, data: { type: 'dm' } })
    const report = await inventoryLegacyUoaTeam(f.db, f.scope)
    assert.ok(report.conflicts.some(row => row.code === 'LOCAL_MEMBERSHIP_ON_BOUND_TEAM'))
    assert.ok(report.conflicts.some(row => row.code === 'CHANNEL_NOT_EMPTY_STANDARD_PROJECT_ROOM'))
    await assert.rejects(applyLegacyUoaTeamMigration(f.db, f.scope, report.digest), /MAPPING_CONFLICT/)
  } finally { await f.cleanup(); const db = new PrismaClient(); await db.user.delete({ where: { id: local.id } }); await db.$disconnect() }
})
