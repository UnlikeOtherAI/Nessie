import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'
import {
  createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient, withAdmittedTeamScope,
  type TeamScopeAdmission,
} from '@nessie/db'
import { createPgPool } from '../../src/db.js'
import { PgRealtimeTransport, type RealtimeNotificationEnvelope } from '../../src/realtime.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; restricted PostgreSQL evidence cannot skip.`)
  return value
}

/** Directory fixtures use only the disposable database's migrator; product operations use the restricted facade. */
export const createRealtimeTeamFixture = async () => {
  const url = required('DATABASE_URL')
  const migration = required('MIGRATION_DATABASE_URL')
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.match(new URL(url).pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  assert.equal(new URL(url).pathname, new URL(migration).pathname)
  assert.ok(new URL(url).username.startsWith(prefix) && new URL(migration).username.startsWith(prefix))
  const fixture = new PrismaClient({ datasources: { db: { url: migration } }, log: [] })
  const organization = await fixture.organization.create({ data: { name: `Realtime fixture ${randomUUID()}` } })
  const human = await fixture.user.create({ data: { email: `${randomUUID()}@realtime.invalid`, displayName: 'Fixture' } })
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({
    data: { name, organizationId: organization.id },
  })))
  const sessions = await Promise.all(teams.map((team) => fixture.authSession.create({ data: {
    id: randomUUID(), userId: human.id, selectedOrganizationId: organization.id, selectedTeamId: team.id,
  } })))
  const admitter = createTeamScopeAdmitter({ verify: async (proof): Promise<TeamScopeAdmission> => {
    assert.ok(proof === 0 || proof === 1)
    const team = teams[proof]!
    const session = sessions[proof]!
    return { organizationId: organization.id, teamId: team.id, principalKind: 'user', principalId: human.id,
      subjectVersion: '0', authorityKind: 'human_session', authorityRef: session.id, authorityFence: '0',
      externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000 }
  } })
  const run = async <T>(team: 0 | 1, body: () => Promise<T>): Promise<T> =>
    withAdmittedTeamScope(await admitter.admit(team), async () => await body())
  const db = getPrismaClient({ connectionLimit: 1, log: [] })
  const pool = createPgPool(url, { max: 1 })
  const transport = new PgRealtimeTransport(pool, url)
  const listener = new Client({ connectionString: required('DISPATCH_CONTROL_DATABASE_URL') })
  const close = async () => {
    await transport.close()
    await listener.end()
    await pool.end()
    await disconnectPrismaClient()
    const owned = { where: { organizationId: organization.id } }
    await fixture.realtimeEvent.deleteMany(owned)
    await fixture.threadStreamEvent.deleteMany(owned)
    await fixture.run.deleteMany(owned)
    await fixture.message.deleteMany(owned)
    await fixture.thread.deleteMany(owned)
    await fixture.channel.deleteMany(owned)
    await fixture.knowledgePage.deleteMany(owned)
    await fixture.knowledgeSpace.deleteMany(owned)
    await fixture.agent.deleteMany(owned)
    await fixture.project.deleteMany(owned)
    await fixture.authSession.deleteMany({ where: { id: { in: sessions.map((session) => session.id) } } })
    await fixture.team.deleteMany({ where: { id: { in: teams.map((team) => team.id) } } })
    await fixture.organization.delete({ where: { id: organization.id } })
    await fixture.user.delete({ where: { id: human.id } })
    await fixture.$disconnect()
  }
  try {
  const products = []
  for (const index of [0, 1] as const) {
    const product = await run(index, async () => {
      const owner = { organizationId: organization.id, teamId: teams[index]!.id, isolationState: 'active' }
      const project = await db.project.create({ data: { ...owner, name: `Project ${index}` } })
      const channel = await db.channel.create({ data: {
        ...owner, projectId: project.id, label: `Room ${index}`, slug: `room-${index}`,
      } })
      const thread = await db.thread.create({ data: { ...owner, channelId: channel.id } })
      const message = await db.message.create({ data: {
        ...owner, threadId: thread.id, role: 'user', content: `SENTINEL-${index}-${randomUUID()}`, replyParticipantIds: [],
      } })
      const agent = await db.agent.create({ data: { ...owner, projectId: project.id, name: `Agent ${index}` } })
      const execution = await db.run.create({ data: { ...owner, threadId: thread.id, agentId: agent.id } })
      const space = await db.knowledgeSpace.create({ data: {
        ...owner, projectId: project.id, name: `Docs ${index}`, createdBy: human.id,
      } })
      const page = await db.knowledgePage.create({ data: {
        ...owner, projectId: project.id, spaceId: space.id, title: `Sheet ${index}`, createdBy: human.id,
      } })
      return { ...owner, project, channel, thread, message, agent, execution, space, page }
    })
    products.push(product)
  }
  const wires: string[] = []
  listener.on('notification', (event) => {
    if (event.channel === 'nessie_realtime' && event.payload) wires.push(event.payload)
  })
  await listener.connect()
  await listener.query("SELECT security.check_closed_catalogue('nessie_dispatch_control')")
  await listener.query('LISTEN nessie_realtime')
  const references: RealtimeNotificationEnvelope[] = []
  await transport.listen((reference) => { references.push(reference) })
  return { fixture, db, pool, transport, run, admitter, organization, human, teams, sessions, products,
    wires, references, close }
  } catch (error) { await close(); throw error }
}
