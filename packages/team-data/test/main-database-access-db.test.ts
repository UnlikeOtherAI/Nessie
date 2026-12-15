import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Client } from 'pg'
import { PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import { openSecret } from '@nessie/runtime'

import {
  createTeamDataConnections,
  dropTeamDatabase,
  ensureTeamDatabase,
  TEAM_DATABASE_ROLE_SECRET_PURPOSE,
} from '../src/index.js'

// Team databases gate nobody's access to the main database. Creating one
// changes nothing there: no privilege is revoked and none is granted, so a
// login made before or after connects as it always did. What keeps a team
// role harmless in the main database is that it owns nothing there and holds
// no privilege on any of its tables, exactly like any other unprivileged
// login. These tests read the main database's access lists and never change
// them.
const databaseUrl = process.env.DATABASE_URL
const dbTest = databaseUrl ? test : test.skip
const ring = 'team-data-main-access-ring-not-a-secret-0123'
const database = { url: databaseUrl!, poolMax: 10, poolMin: 0, slowQueryMs: 0 }
const mainName = databaseUrl ? decodeURIComponent(new URL(databaseUrl).pathname.slice(1)) : ''

type Login = { login: string; password: string }

const admin = async <T>(fn: (client: Client) => Promise<T>): Promise<T> => {
  const client = new Client({ connectionString: databaseUrl })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

const addressFor = (who: Login, name: string): string => {
  const url = new URL(databaseUrl!)
  url.username = who.login
  url.password = who.password
  url.pathname = `/${name}`
  url.search = ''
  return url.href
}

/** Whether this login opens a connection to this database. A refusal must be Postgres's own "permission denied". */
const connects = async (who: Login, name: string): Promise<boolean> => {
  const client = new Client({ connectionString: addressFor(who, name) })
  client.on('error', () => undefined)
  try {
    await client.connect()
    return true
  } catch (error) {
    assert.equal((error as { code?: string }).code, '42501')
    return false
  } finally {
    await client.end().catch(() => undefined)
  }
}

/** The access lists a team database must leave alone: the main database's own and its `public` schema's. */
type AccessLists = { database: string | null; schema: string | null }
const MAIN_ACCESS_LISTS = `
  SELECT (SELECT datacl::text FROM pg_database WHERE datname = current_database()) AS database,
    (SELECT nspacl::text FROM pg_namespace WHERE nspname = 'public') AS schema`
const mainAccessLists = () => admin(async (client) =>
  (await client.query<AccessLists>(MAIN_ACCESS_LISTS)).rows[0]!)

/** A login as an installation might have beside Nessie's own: no superuser, no ownership, no grants. */
const ordinaryLogin = async (t: TestContext, prefix: string): Promise<Login> => {
  const login = `${prefix}_${randomBytes(6).toString('hex')}`
  const password = randomBytes(16).toString('hex')
  await admin((client) => client.query(`CREATE ROLE "${login}" LOGIN PASSWORD '${password}'`))
  t.after(() => admin((client) => client.query(`DROP ROLE IF EXISTS "${login}"`)))
  return { login, password }
}

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `Team data ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Tables' } })
  const teams = [
    await prisma.team.create({ data: { name: 'Tables one', projectId: project.id } }),
    await prisma.team.create({ data: { name: 'Tables two', projectId: project.id } }),
  ]
  const connections = createTeamDataConnections({
    config: { database, teamData: DEFAULT_TEAM_DATA_CONFIG }, prisma, encryptionKeyRing: ring,
  })
  t.after(async () => {
    await connections.close()
    for (const team of teams) await dropTeamDatabase(connections, team.id)
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const teamLogin = async (teamId: string): Promise<Login & { databaseName: string }> => {
    const row = await prisma.teamDatabase.findUniqueOrThrow({ where: { teamId } })
    return {
      login: row.roleName,
      password: openSecret(ring, row.roleSecret, TEAM_DATABASE_ROLE_SECRET_PURPOSE),
      databaseName: row.databaseName,
    }
  }
  return { connections, teamIds: teams.map((team) => team.id), teamLogin }
}

const refusal = async (client: Client, statement: string): Promise<string | undefined> => {
  try {
    await client.query(statement)
    return undefined
  } catch (error) {
    return (error as { code?: string }).code
  }
}

/** What a login can do in the main database: which of its tables and sequences it may use, and what it may make. */
const reachInMain = async (who: Login) => {
  const client = new Client({ connectionString: addressFor(who, mainName) })
  client.on('error', () => undefined)
  await client.connect()
  try {
    const relations = (await client.query<{ tables: string; usable: string; sequences: string }>(`
      SELECT count(*) FILTER (WHERE c.relkind IN ('r', 'p', 'v', 'm')) AS tables,
        count(*) FILTER (WHERE c.relkind IN ('r', 'p', 'v', 'm') AND has_table_privilege(
          c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')) AS usable,
        count(*) FILTER (WHERE c.relkind = 'S'
          AND has_sequence_privilege(c.oid, 'USAGE, SELECT, UPDATE')) AS sequences
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'`)).rows[0]!
    const probe = `nt_probe_${randomBytes(6).toString('hex')}`
    return {
      tables: Number(relations.tables),
      usableTables: Number(relations.usable),
      usableSequences: Number(relations.sequences),
      readsATable: await refusal(client, 'SELECT 1 FROM public.team_databases LIMIT 1'),
      createsATable: await refusal(client, `CREATE TABLE public."${probe}" (x integer)`),
      createsASchema: await refusal(client, `CREATE SCHEMA "${probe}"`),
    }
  } finally {
    await client.end().catch(() => undefined)
  }
}

dbTest('a login made before or after a team database connects to the main one with no grant', async (t) => {
  const before = await ordinaryLogin(t, 'nt_before')
  const f = await fixture(t)
  const untouched = await mainAccessLists()
  assert.equal(await connects(before, mainName), true)

  await ensureTeamDatabase(f.connections, f.teamIds[0]!)
  const afterFirst = await ordinaryLogin(t, 'nt_after')
  assert.equal(await connects(before, mainName), true)
  assert.equal(await connects(afterFirst, mainName), true)
  assert.deepEqual(await mainAccessLists(), untouched)

  await ensureTeamDatabase(f.connections, f.teamIds[1]!)
  const afterSecond = await ordinaryLogin(t, 'nt_later')
  assert.equal(await connects(before, mainName), true)
  assert.equal(await connects(afterFirst, mainName), true)
  assert.equal(await connects(afterSecond, mainName), true)
  assert.deepEqual(await mainAccessLists(), untouched)
})

dbTest('a team role in the main database reads no table and makes nothing, like any other login', async (t) => {
  const ordinary = await ordinaryLogin(t, 'nt_plain')
  const f = await fixture(t)
  await ensureTeamDatabase(f.connections, f.teamIds[0]!)
  const team = await f.teamLogin(f.teamIds[0]!)

  const reach = await reachInMain(team)
  assert.ok(reach.tables > 0, 'the main database holds tables to be kept from')
  assert.equal(reach.usableTables, 0)
  assert.equal(reach.usableSequences, 0)
  assert.equal(reach.readsATable, '42501')
  assert.equal(reach.createsATable, '42501')
  assert.equal(reach.createsASchema, '42501')
  // A team role holds nothing there that an unprivileged login does not.
  assert.deepEqual(reach, await reachInMain(ordinary))
})

dbTest('a team database refuses every login but its own role', async (t) => {
  const ordinary = await ordinaryLogin(t, 'nt_plain')
  const f = await fixture(t)
  await ensureTeamDatabase(f.connections, f.teamIds[0]!)
  await ensureTeamDatabase(f.connections, f.teamIds[1]!)
  const first = await f.teamLogin(f.teamIds[0]!)
  const second = await f.teamLogin(f.teamIds[1]!)
  assert.equal(await connects(first, first.databaseName), true)
  assert.equal(await connects(second, first.databaseName), false)
  assert.equal(await connects(ordinary, first.databaseName), false)
  assert.equal(await connects(ordinary, second.databaseName), false)
})
