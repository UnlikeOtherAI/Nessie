import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient, withAdmittedTeamScope,
  type TeamScopeAdmission,
} from '../src/index.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; home-key PostgreSQL proof cannot skip.`)
  return value
}

test('roots, private assistants and app homes have independent real-team keys', async (t) => {
  const runtime = new URL(required('DATABASE_URL'))
  const migration = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(runtime.username.startsWith(prefix) && migration.username.startsWith(prefix))
  assert.equal(runtime.pathname, migration.pathname)
  assert.match(runtime.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `Homes ${randomUUID()}` } })
  const [human, other] = await Promise.all([0, 1].map(() => fixture.user.create({ data: {
    email: `${randomUUID()}@homes.invalid`, displayName: 'Local fixture',
  } })))
  assert.ok(human && other)
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { name, organizationId: org.id } })))
  const sessions = await Promise.all(teams.map((team) => fixture.authSession.create({ data: {
    id: randomUUID(), userId: human.id, selectedOrganizationId: org.id, selectedTeamId: team.id,
  } })))
  const otherSession = await fixture.authSession.create({ data: {
    id: randomUUID(), userId: other.id, selectedOrganizationId: org.id, selectedTeamId: teams[0]!.id,
  } })
  const admitter = createTeamScopeAdmitter({ verify: async (proof): Promise<TeamScopeAdmission> => {
    assert.ok(proof === 0 || proof === 1 || proof === 'other')
    const team = teams[proof === 1 ? 1 : 0]!
    const actor = proof === 'other' ? other : human
    const session = proof === 'other' ? otherSession : sessions[proof]!
    return { organizationId: org.id, teamId: team.id, principalId: actor.id, principalKind: 'user', subjectVersion: '0',
      authorityKind: 'human_session', authorityRef: session.id, authorityFence: '0', externalOrganizationId: null,
      externalTeamId: null, expiresAt: Date.now() + 30_000 }
  } })
  const scoped = async <T>(proof: number | 'other', body: () => Promise<T>): Promise<T> =>
    withAdmittedTeamScope(await admitter.admit(proof), async () => await body())
  const db = getPrismaClient({ connectionLimit: 1 })
  const roots: string[] = []
  const apps: string[] = []
  const channels: string[] = []
  const assistants: string[] = []
  const slug = `fixture-${randomUUID()}`
  const dm = `fixture:${human.id}`
  const legacy = await fixture.project.create({ data: {
    organizationId: org.id, teamId: teams[0]!.id, name: 'Sealed legacy root', channelRoot: true,
  } })
  try {
    await t.test('one active root in each real team leaves historical bytes sealed', async () => {
      for (const proof of [0, 1]) {
        await scoped(proof, async () => {
          const root = await db.project.create({ data: { organizationId: org.id, name: 'Channels', channelRoot: true } })
          assert.equal(root.teamId, teams[proof]!.id)
          roots.push(root.id)
          await assert.rejects(db.project.create({ data: { organizationId: org.id, name: 'Duplicate', channelRoot: true } }))
          assert.equal(await db.project.findUnique({ where: { id: legacy.id } }), null)
        })
      }
      assert.equal((await fixture.project.findUniqueOrThrow({ where: { id: legacy.id } })).name, 'Sealed legacy root')
      assert.equal((await fixture.project.findUniqueOrThrow({ where: { id: legacy.id } })).isolationState, 'sealed')
    })
    await t.test('each user owns one personal assistant in each admitted team', async () => {
      for (const proof of [0, 1, 'other'] as const) {
        await scoped(proof, async () => {
          const ownerUserId = proof === 'other' ? other.id : human.id
          const data = { organizationId: org.id, ownerUserId, name: 'Personal assistant',
            agentKind: 'personal_assistant' as const, systemManaged: true, surfacePolicy: 'dm_only' as const,
            delegationMode: 'act_as_requesting_user' as const, visibility: 'private' as const }
          const assistant = await db.agent.create({ data })
          assistants.push(assistant.id)
          assert.equal(assistant.teamId, teams[proof === 1 ? 1 : 0]!.id)
          assert.equal(assistant.ownerUserId, ownerUserId)
          assert.equal((await db.agent.findMany({ where: { agentKind: 'personal_assistant' } })).length, 1)
          await assert.rejects(db.agent.update({ where: { id: assistant.id }, data: { visibility: 'team' } }))
          await assert.rejects(db.agent.create({ data }))
          await assert.rejects(db.agent.create({ data: { ...data, ownerUserId: null } }))
          if (proof === 'other') {
            assert.equal(await db.agent.findUnique({ where: { id: assistants[0]! } }), null)
            assert.equal((await db.agent.updateMany({ where: { id: assistants[0]! }, data: { name: 'Foreign edit' } })).count, 0)
            assert.equal((await db.agent.deleteMany({ where: { id: assistants[0]! } })).count, 0)
          }
        })
      }
    })
    await t.test('the same code slug and DM key create independent team homes', async () => {
      for (const proof of [0, 1]) {
        await scoped(proof, async () => {
          const app = await db.agent.create({ data: { organizationId: org.id, name: 'App blueprint',
            systemManaged: true, systemSlug: slug, ownerUserId: null } })
          apps.push(app.id)
          await assert.rejects(db.agent.create({ data: { organizationId: org.id, name: 'Duplicate', systemSlug: slug } }))
          const channel = await db.channel.create({ data: { organizationId: org.id, teamId: teams[proof]!.id,
            projectId: roots[proof]!, label: 'Private app home', slug: randomUUID(), type: 'dm', visibility: 'private', dmKey: dm } })
          channels.push(channel.id)
          await db.channelMember.create({ data: { channelId: channel.id, userId: human.id } })
          await db.agentBinding.create({ data: { channelId: channel.id, agentId: app.id } })
          assert.equal((await db.channel.findUniqueOrThrow({ where: {
            organizationId_teamId_dmKey: { organizationId: org.id, teamId: teams[proof]!.id, dmKey: dm },
          } })).id, channel.id)
          assert.equal((await db.agent.findUniqueOrThrow({ where: {
            organizationId_teamId_systemSlug: { organizationId: org.id, teamId: teams[proof]!.id, systemSlug: slug },
          } })).id, app.id)
        })
      }
    })
    await t.test('changing selection cannot expose a sibling home or its app instance', async () => {
      for (const proof of [0, 1]) {
        await scoped(proof, async () => {
          const sibling = proof === 0 ? 1 : 0
          assert.equal(await db.channel.findUnique({ where: { id: channels[sibling]! } }), null)
          assert.equal(await db.agent.findUnique({ where: { id: apps[sibling]! } }), null)
          assert.equal((await db.project.findMany({ where: { channelRoot: true } })).length, 1)
          const personal = await db.agent.findMany({ where: { agentKind: 'personal_assistant' } })
          assert.equal(personal.length, 1)
          assert.equal(personal[0]!.ownerUserId, human.id)
          assert.equal(await db.agent.findUnique({ where: { id: assistants[2]! } }), null)
        })
      }
    })
  } finally {
    await disconnectPrismaClient()
    await fixture.$disconnect()
  }
})
