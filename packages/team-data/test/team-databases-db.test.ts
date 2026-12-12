import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Client } from 'pg'
import { PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import { openSecret } from '@nessie/runtime'

import {
  createTeamDataConnections,
  dropTeamDatabase,
  ensureTeamDatabase,
  getTeamDatabaseStatus,
  isTeamDataRefusal,
  resolveTeamDataSettings,
  TEAM_DATA_FORMAT_VERSION,
  TEAM_DATABASE_ROLE_SECRET_PURPOSE,
  teamDatabaseNames,
} from '../src/index.js'

// Every team here is new, and every database and role it gets is dropped.
const databaseUrl = process.env.DATABASE_URL
const dbTest = databaseUrl ? test : test.skip
const ring = 'team-data-test-ring-not-a-secret-0123456789'

const settingsWith = (poolMax: number) => resolveTeamDataSettings({
  database: { url: databaseUrl!, poolMax: 10, poolMin: 0, slowQueryMs: 0 },
  teamData: { ...DEFAULT_TEAM_DATA_CONFIG, poolMax },
})

const fixture = async (t: TestContext, options: { teams?: number; poolMax?: number; poolWaitMs?: number } = {}) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `Team data ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Tables' } })
  const teams = await Promise.all(Array.from({ length: options.teams ?? 1 }, () =>
    prisma.team.create({ data: { name: 'Tables', projectId: project.id } })))
  const connections = createTeamDataConnections({
    config: {
      database: { url: databaseUrl!, poolMax: 10, poolMin: 0, slowQueryMs: 0 },
      teamData: DEFAULT_TEAM_DATA_CONFIG,
    },
    prisma, encryptionKeyRing: ring, settings: settingsWith(options.poolMax ?? 3), poolWaitMs: options.poolWaitMs,
  })
  t.after(async () => {
    await connections.close()
    for (const team of teams) await dropTeamDatabase(connections, team.id)
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  return { prisma, organization, teams, teamIds: teams.map((team) => team.id), connections }
}

const admin = async <T>(fn: (client: Client) => Promise<T>): Promise<T> => {
  const client = new Client({ connectionString: databaseUrl })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

const databaseExists = (name: string) => admin(async (client) =>
  (await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount === 1)
const roleExists = (name: string) => admin(async (client) =>
  (await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [name])).rowCount === 1)

dbTest('reading the status never creates a database', async (t) => {
  const f = await fixture(t)
  assert.deepEqual(await getTeamDatabaseStatus(f.connections, f.teamIds[0]!), { database: 'none' })
  assert.equal(await f.prisma.teamDatabase.count({ where: { teamId: f.teamIds[0]! } }), 0)
  await assert.rejects(f.connections.withTeamDatabase(f.teamIds[0]!, 'read', async () => 1),
    (error: unknown) => isTeamDataRefusal(error, 'not_available'))
})

dbTest('ten concurrent calls create the database once, with its bookkeeping', async (t) => {
  const f = await fixture(t)
  const teamId = f.teamIds[0]!
  const results = await Promise.all(Array.from({ length: 10 }, () => ensureTeamDatabase(f.connections, teamId)))
  const names = teamDatabaseNames(teamId)
  for (const placement of results) {
    assert.equal(placement.state, 'ready')
    assert.equal(placement.databaseName, names.databaseName)
  }
  const rows = await f.prisma.teamDatabase.findMany({ where: { teamId } })
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.formatVersion, TEAM_DATA_FORMAT_VERSION)
  assert.equal(rows[0]!.organizationId, f.organization.id)
  assert.ok(rows[0]!.readyAt)
  assert.ok(rows[0]!.roleSecret.length > 0)
  assert.deepEqual(await getTeamDatabaseStatus(f.connections, teamId), { database: 'ready' })
  assert.ok(await databaseExists(names.databaseName))
  const tables = await f.connections.withTeamDatabase(teamId, 'read', async ({ client }) =>
    (await client.query<{ name: string }>(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = \'td\' ORDER BY 1')).rows)
  assert.deepEqual(tables.map((row) => row.name), ['changes', 'columns', 'idempotency', 'imports', 'meta', 'tables', 'views'])
})

dbTest('a failed database is retried after 30 seconds and succeeds; inside them it answers unavailable', async (t) => {
  const f = await fixture(t)
  const teamId = f.teamIds[0]!
  const names = teamDatabaseNames(teamId)
  await f.prisma.teamDatabase.create({ data: { teamId, organizationId: f.organization.id, serverKey: 'primary',
    ...names, roleSecret: '', state: 'failed', failureCode: 'server_unreachable' } })
  await assert.rejects(ensureTeamDatabase(f.connections, teamId),
    (error: unknown) => isTeamDataRefusal(error, 'database_unavailable'))
  assert.deepEqual(await getTeamDatabaseStatus(f.connections, teamId),
    { database: 'failed', failureCode: 'server_unreachable' })
  await f.prisma.$executeRaw`UPDATE team_databases SET updated_at = now() - interval '1 minute' WHERE team_id = ${teamId}::uuid`
  const placement = await ensureTeamDatabase(f.connections, teamId)
  assert.equal(placement.state, 'ready')
  const row = await f.prisma.teamDatabase.findUniqueOrThrow({ where: { teamId } })
  assert.equal(row.failureCode, null)
})

dbTest('a database that is already there is adopted, with what it holds', async (t) => {
  const f = await fixture(t)
  const teamId = f.teamIds[0]!
  await ensureTeamDatabase(f.connections, teamId)
  await f.connections.withTeamDatabase(teamId, 'write', async ({ client }) => {
    await client.query('INSERT INTO td.meta (key, value) VALUES ($1, to_jsonb($2::text))', ['marker', 'kept'])
  })
  // The main database restored to before the team's database existed: its row is gone, the database is not.
  await f.prisma.teamDatabase.deleteMany({ where: { teamId } })
  await f.connections.forgetTeam(teamId)
  const placement = await ensureTeamDatabase(f.connections, teamId)
  assert.equal(placement.state, 'ready')
  const marker = await f.connections.withTeamDatabase(teamId, 'read', async ({ client }) =>
    (await client.query<{ value: string }>('SELECT value #>> \'{}\' AS value FROM td.meta WHERE key = $1', ['marker']))
      .rows[0]?.value)
  assert.equal(marker, 'kept')
})

dbTest('a team database is closed to every role but its own', async (t) => {
  const f = await fixture(t, { teams: 2 })
  const [first, second] = await Promise.all(f.teamIds.map(async (teamId) => {
    await ensureTeamDatabase(f.connections, teamId)
    const row = await f.prisma.teamDatabase.findUniqueOrThrow({ where: { teamId } })
    return { row, password: openSecret(ring, row.roleSecret, TEAM_DATABASE_ROLE_SECRET_PURPOSE) }
  }))
  const address = (login: { row: { roleName: string }; password: string }, database: string) => {
    const url = new URL(databaseUrl!)
    url.username = login.row.roleName
    url.password = login.password
    url.pathname = `/${database}`
    url.search = ''
    return url.href
  }
  const own = new Client({ connectionString: address(first!, first!.row.databaseName) })
  await own.connect()
  await own.end()
  // Another team's role is refused by this team's database.
  const other = new Client({ connectionString: address(second!, first!.row.databaseName) })
  other.on('error', () => undefined)
  await assert.rejects(other.connect(), (error: unknown) => (error as { code?: string }).code === '42501')
  await other.end().catch(() => undefined)
})

dbTest('a read-mode connection refuses a write', async (t) => {
  const f = await fixture(t)
  const teamId = f.teamIds[0]!
  await ensureTeamDatabase(f.connections, teamId)
  await assert.rejects(f.connections.withTeamDatabase(teamId, 'read', async ({ client }) => {
    await client.query('INSERT INTO td.meta (key, value) VALUES ($1, $2)', ['nope', '1'])
  }), (error: unknown) => (error as { code?: string }).code === '25006')
  // The connection is still good for the next call.
  const count = await f.connections.withTeamDatabase(teamId, 'read', async ({ client }) =>
    Number((await client.query<{ n: string }>('SELECT count(*)::text AS n FROM td.meta WHERE key = $1', ['nope']))
      .rows[0]!.n))
  assert.equal(count, 0)
})

dbTest('past the connection cap a request queues, then answers busy when the wait runs out', async (t) => {
  const f = await fixture(t, { teams: 2, poolMax: 1, poolWaitMs: 400 })
  const [first, second] = f.teamIds as [string, string]
  await ensureTeamDatabase(f.connections, first)
  await ensureTeamDatabase(f.connections, second)
  const stats = () => (f.connections as unknown as { poolStats: () => { open: number; waiting: number } }).poolStats()

  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  const holding = f.connections.withTeamDatabase(first, 'read', async () => held)
  await new Promise((resolve) => setTimeout(resolve, 50))
  const queued = f.connections.withTeamDatabase(second, 'read', async ({ client }) =>
    (await client.query<{ name: string }>('SELECT current_database() AS name')).rows[0]!.name)
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(stats().open, 1)
  assert.equal(stats().waiting, 1)
  release()
  await holding
  assert.equal(await queued, teamDatabaseNames(second).databaseName)

  let releaseAgain!: () => void
  const heldAgain = new Promise<void>((resolve) => { releaseAgain = resolve })
  const holdingAgain = f.connections.withTeamDatabase(first, 'read', async () => heldAgain)
  await new Promise((resolve) => setTimeout(resolve, 50))
  await assert.rejects(f.connections.withTeamDatabase(second, 'read', async () => 1),
    (error: unknown) => isTeamDataRefusal(error, 'busy'))
  releaseAgain()
  await holdingAgain
})

dbTest('dropping a team database is repeatable', async (t) => {
  const f = await fixture(t)
  const teamId = f.teamIds[0]!
  const names = teamDatabaseNames(teamId)
  await ensureTeamDatabase(f.connections, teamId)
  await dropTeamDatabase(f.connections, teamId)
  await dropTeamDatabase(f.connections, teamId)
  assert.equal(await databaseExists(names.databaseName), false)
  assert.equal(await roleExists(names.roleName), false)
  assert.equal(await f.prisma.teamDatabase.count({ where: { teamId } }), 0)
})
