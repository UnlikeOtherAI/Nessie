import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  createAuthControlAdmitter, createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient,
  TeamScopeError, withAdmittedTeamScope, type AdmittedAuthControl, type TeamScopeAdmission,
} from '../src/index.js'
import { visibleUserAlertWhere } from '../src/user-alerts.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; recipient visibility proof cannot skip.`)
  return value
}

test('alert visibility uses the original recipient and fresh role without identity mirrors', async (t) => {
  const runtime = new URL(required('DATABASE_URL'))
  const migration = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(runtime.username.startsWith(prefix) && migration.username.startsWith(prefix))
  assert.equal(runtime.pathname, migration.pathname)
  assert.match(runtime.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `Recipient ${randomUUID()}` } })
  const human = await fixture.user.create({ data: { email: `${randomUUID()}@recipient.invalid`, displayName: 'Local fixture' } })
  const other = await fixture.user.create({ data: { email: `${randomUUID()}@recipient.invalid`, displayName: 'Other local fixture' } })
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { name, organizationId: org.id } })))
  const sessions = await Promise.all(teams.map((team) => fixture.authSession.create({ data: {
    id: randomUUID(), userId: human.id, selectedOrganizationId: org.id, selectedTeamId: team.id,
  } })))
  const admission = (proof: number): TeamScopeAdmission => ({
    organizationId: org.id, teamId: teams[proof]!.id, principalId: human.id, principalKind: 'user', subjectVersion: '0',
    authorityKind: 'human_session', authorityRef: sessions[proof]!.id, authorityFence: '0',
    externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000,
  })
  const admitter = createTeamScopeAdmitter({ verify: async (proof) => {
    assert.ok(proof === 0 || proof === 1)
    return admission(proof)
  } })
  const scoped = async <T>(proof: number, body: () => Promise<T>): Promise<T> =>
    withAdmittedTeamScope(await admitter.admit(proof), body)
  const role = (proof: number, organizationRole: string): Promise<AdmittedAuthControl> =>
    createAuthControlAdmitter({ verify: async () => ({ ...admission(proof), kind: 'interactive_session',
      issuerId: 'local-recipient-fixture', evidenceDigest: 'a'.repeat(64), uoaOrganizationRole: organizationRole,
    }) }).admit('fixed trusted original recipient role')
  const db = getPrismaClient({ connectionLimit: 1 })
  const ids: string[] = []
  const markers: string[] = []
  const channels: string[] = []
  try {
    for (const proof of [0, 1]) await scoped(proof, async () => {
      const project = await db.project.create({ data: { organizationId: org.id, name: 'Recipient' } })
      const channel = await db.channel.create({ data: { organizationId: org.id, teamId: teams[proof]!.id,
        projectId: project.id, label: 'Own private source', slug: randomUUID(), visibility: 'private' } })
      channels.push(channel.id)
      await db.channelMember.create({ data: { channelId: channel.id, userId: human.id } })
      const thread = await db.thread.create({ data: { channelId: channel.id } })
      const message = await db.message.create({ data: { threadId: thread.id, role: 'user', userId: human.id, content: 'Source' } })
      const mention = await db.userAlert.create({ data: { organizationId: org.id, userId: human.id,
        kind: 'mention', messageId: message.id, threadId: thread.id, channelId: channel.id,
        eventKey: 'same-source-event' } })
      ids.push(mention.id)
      const marker = await db.budgetAlert.create({ data: { organizationId: org.id, scopeType: 'team', scopeId: teams[proof]!.id,
        period: 'monthly', periodStart: new Date('2026-09-01T00:00:00Z'), kind: 'threshold', percentUsed: 85 } })
      markers.push(marker.id)
      await db.userAlert.create({ data: { organizationId: org.id, userId: human.id, kind: 'budget_alert',
        budgetAlertId: marker.id, eventKey: 'same-budget-event' } })
    })
    await t.test('normal mention reads work without local membership rows and stay in one Team', async () => {
      for (const proof of [0, 1]) await scoped(proof, async () => {
        const where = visibleUserAlertWhere({ organizationId: org.id, userId: human.id })
        const rows = await db.userAlert.findMany({ where })
        assert.deepEqual(rows.map((row) => row.id), [ids[proof]])
        assert.equal(await db.userAlert.findUnique({ where: { id: ids[1 - proof]! } }), null)
      })
      assert.equal(await fixture.organizationMember.count({ where: { organizationId: org.id } }), 0)
    })
    await t.test('fresh owner and admin roles show management attention; member/missing proof does not', async () => {
      await scoped(0, async () => {
        for (const [organizationRole, expected] of [['owner', 2], ['admin', 2], ['member', 1]] as const) {
          const authority = await role(0, organizationRole)
          const where = visibleUserAlertWhere({ organizationId: org.id, userId: human.id, authority })
          assert.equal(await db.userAlert.count({ where }), expected)
          assert.equal(JSON.stringify(where).includes('organizationMembers'), false)
        }
      })
    })
    await t.test('another Team, recipient, session or unbranded role cannot authorize a bell', async () => {
      await scoped(0, async () => {
        const sibling = await role(1, 'owner')
        assert.throws(() => visibleUserAlertWhere({
          organizationId: org.id, userId: human.id, authority: sibling,
        }), TeamScopeError)
        const authority = await role(0, 'owner')
        assert.throws(() => visibleUserAlertWhere({
          organizationId: org.id, userId: other.id, authority,
        }), TeamScopeError)
        assert.throws(() => visibleUserAlertWhere({ organizationId: org.id, userId: human.id,
          authority: { ...authority, authorityRef: randomUUID() } as AdmittedAuthControl }), TeamScopeError)
        assert.throws(() => visibleUserAlertWhere({ organizationId: org.id, userId: human.id,
          authority: { ...authority } as AdmittedAuthControl }), TeamScopeError)
      })
      assert.throws(() => visibleUserAlertWhere({ organizationId: org.id, userId: human.id }), TeamScopeError)
    })
    await t.test('current product source membership and deletion remove stale attention', async () => {
      await scoped(0, async () => {
        await db.channelMember.deleteMany({ where: { channelId: channels[0]!, userId: human.id } })
        const ordinary = visibleUserAlertWhere({ organizationId: org.id, userId: human.id })
        assert.equal(await db.userAlert.count({ where: ordinary }), 0)
        await db.channelMember.create({ data: { channelId: channels[0]!, userId: human.id } })
        const authority = await role(0, 'owner')
        const administrative = visibleUserAlertWhere({ organizationId: org.id, userId: human.id, authority })
        assert.equal(await db.userAlert.count({ where: administrative }), 2)
        await db.budgetAlert.delete({ where: { id: markers[0]! } })
        assert.equal(await db.userAlert.count({ where: administrative }), 1)
      })
    })
    await t.test('session revocation rejects the next original-recipient query', async () => {
      await scoped(0, async () => {
        const where = visibleUserAlertWhere({ organizationId: org.id, userId: human.id, authority: await role(0, 'owner') })
        await fixture.authSession.update({ where: { id: sessions[0]!.id }, data: { revokedAt: new Date() } })
        await assert.rejects(db.userAlert.findMany({ where }))
      })
    })
  } finally {
    await disconnectPrismaClient()
    await fixture.$disconnect()
  }
})
