import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  createScopedPgPool, createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient,
  withAdmittedTeamScope, type TeamScopeAdmission,
} from '../src/index.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; Browserbase reference proof cannot skip.`)
  return value
}

test('opaque provider project handles keep exact Team connection and session lineage', async (t) => {
  const runtime = new URL(required('DATABASE_URL'))
  const migration = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(runtime.username.startsWith(prefix) && migration.username.startsWith(prefix))
  assert.equal(runtime.pathname, migration.pathname)
  assert.match(runtime.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `Provider handles ${randomUUID()}` } })
  const human = await fixture.user.create({ data: { email: `${randomUUID()}@browser.invalid`, displayName: 'Fixture' } })
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { name, organizationId: org.id } })))
  const sessions = await Promise.all(teams.map((team) => fixture.authSession.create({ data: {
    id: randomUUID(), userId: human.id, selectedOrganizationId: org.id, selectedTeamId: team.id,
  } })))
  const admitter = createTeamScopeAdmitter({ verify: async (proof): Promise<TeamScopeAdmission> => {
    assert.ok(proof === 0 || proof === 1)
    return { organizationId: org.id, teamId: teams[proof]!.id, principalId: human.id, principalKind: 'user',
      subjectVersion: '0', authorityKind: 'human_session', authorityRef: sessions[proof]!.id, authorityFence: '0',
      externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000 }
  } })
  const scoped = async <T>(proof: number, body: () => Promise<T>): Promise<T> =>
    withAdmittedTeamScope(await admitter.admit(proof), body)
  const db = getPrismaClient({ connectionLimit: 1 })
  const native = createScopedPgPool(runtime.toString(), { max: 1 })
  const homes: { projectId: string; threadId: string; agentId: string; runId: string }[] = []
  const connections: string[] = []
  try {
    for (const proof of [0, 1]) await scoped(proof, async () => {
      const project = await db.project.create({ data: { organizationId: org.id, name: 'Own project' } })
      const channel = await db.channel.create({ data: { organizationId: org.id, teamId: teams[proof]!.id,
        projectId: project.id, label: 'Own room', slug: randomUUID() } })
      const thread = await db.thread.create({ data: { channelId: channel.id } })
      const agent = await db.agent.create({ data: { organizationId: org.id, name: 'Own browser agent' } })
      const run = await db.run.create({ data: { agentId: agent.id, threadId: thread.id, principalUserId: human.id } })
      homes.push({ projectId: project.id, threadId: thread.id, agentId: agent.id, runId: run.id })
    })
    await t.test('each connection retains its provider handle and bound key reference', async () => {
      for (const proof of [0, 1]) await scoped(proof, async () => {
        const apiKeyRef = `secret_browserbase_fixture_${randomUUID()}`
        const row = await db.cloudBrowserConnection.create({ data: { organizationId: org.id,
          scope: 'organization', projectId: 'provider-project-handle', apiKeyRef, createdByUserId: human.id } })
        connections.push(row.id)
        assert.equal(row.teamId, teams[proof]!.id)
        assert.equal(row.projectId, 'provider-project-handle')
        assert.equal(row.apiKeyRef, apiKeyRef)
        // A provider identifier that happens to equal a foreign UUID remains data.
        await db.cloudBrowserConnection.update({
          where: { id: row.id }, data: { projectId: homes[1 - proof]!.projectId },
        })
        assert.equal(await db.project.findUnique({ where: { id: homes[1 - proof]!.projectId } }), null)
      })
    })
    await t.test('actual own connection, run, thread and agent create an own session', async () => {
      for (const proof of [0, 1]) await scoped(proof, async () => {
        const home = homes[proof]!
        const row = await db.cloudBrowserSession.create({ data: { organizationId: org.id,
          connectionId: connections[proof]!, runId: home.runId, threadId: home.threadId, agentId: home.agentId,
          expiresAt: new Date(Date.now() + 60_000) } })
        assert.equal(row.teamId, teams[proof]!.id)
      })
    })
    await t.test('Prisma rejects every foreign structural session reference', async () => {
      await scoped(0, async () => {
        const own = homes[0]!
        for (const foreign of [{ connectionId: connections[1]! }, { runId: homes[1]!.runId },
          { threadId: homes[1]!.threadId }, { agentId: homes[1]!.agentId }]) {
          await assert.rejects(db.cloudBrowserSession.create({ data: { organizationId: org.id,
            connectionId: connections[0]!, runId: own.runId, threadId: own.threadId, agentId: own.agentId,
            expiresAt: new Date(Date.now() + 60_000), ...foreign } }))
        }
        assert.equal(await db.cloudBrowserConnection.findUnique({ where: { id: connections[1]! } }), null)
      })
    })
    await t.test('native SQL cannot turn the provider handle into cross-Team session authority', async () => {
      await scoped(0, async () => {
        await assert.rejects(native.query(`INSERT INTO public.cloud_browser_sessions
          (id,organization_id,connection_id,thread_id,agent_id,expires_at,updated_at)
          VALUES($1,$2,$3,$4,$5,now()+interval '1 minute',now())`,
        [randomUUID(), org.id, connections[0]!, homes[1]!.threadId, homes[1]!.agentId]))
      })
    })
  } finally {
    await native.end()
    await disconnectPrismaClient()
    await fixture.$disconnect()
  }
})
