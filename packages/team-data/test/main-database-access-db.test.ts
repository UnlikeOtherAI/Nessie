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
  protectMainDatabase,
  resolveTeamDataSettings,
  TEAM_DATABASE_ROLE_SECRET_PURPOSE,
} from '../src/index.js'
import type { TeamDataSettings } from '../src/types.js'

// Creating a team database must not cut any existing login off the main
// database. A scratch database stands in for the main one here, so these
// tests never touch the real main database's access list.
const databaseUrl = process.env.DATABASE_URL
const dbTest = databaseUrl ? test : test.skip
const ring = 'team-data-main-access-ring-not-a-secret-0123'
const database = { url: databaseUrl!, poolMax: 10, poolMin: 0, slowQueryMs: 0 }

const admin = async <T>(fn: (client: Client) => Promise<T>): Promise<T> => {
  const client = new Client({ connectionString: databaseUrl })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

const addressFor = (user: string, password: string, name: string): string => {
  const url = new URL(databaseUrl!)
  url.username = user
  url.password = password
  url.pathname = `/${name}`
  url.search = ''
  return url.href
}

/** Whether this login opens a connection to this database. A refusal must be Postgres's own "permission denied". */
const connects = async (user: string, password: string, name: string): Promise<boolean> => {
  const client = new Client({ connectionString: addressFor(user, password, name) })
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

const accessList = (name: string) => admin(async (client) =>
  (await client.query<{ acl: string | null }>(
    'SELECT datacl::text AS acl FROM pg_database WHERE datname = $1', [name])).rows[0]?.acl ?? null)

const publicMayConnect = (name: string) => admin(async (client) =>
  (await client.query<{ open: boolean }>(
    'SELECT has_database_privilege(\'public\', $1, \'CONNECT\') AS open', [name])).rows[0]!.open)

/** A login as an installation might have beside Nessie's own: no superuser, no ownership, no grants. */
const ordinaryLogin = async (t: TestContext, prefix: string) => {
  const login = `${prefix}_${randomBytes(6).toString('hex')}`
  const password = randomBytes(16).toString('hex')
  await admin((client) => client.query(`CREATE ROLE "${login}" LOGIN PASSWORD '${password}'`))
  t.after(() => admin(async (client) => {
    // The role may hold CONNECT on a database by now; a role with privileges cannot be dropped.
    await client.query(`DROP OWNED BY "${login}"`)
    await client.query(`DROP ROLE IF EXISTS "${login}"`)
  }))
  return { login, password }
}

/** A fresh database, open to every role as Postgres makes them, standing in for the main database. */
const scratchMain = async (t: TestContext): Promise<string> => {
  const name = `nt_main_${randomBytes(6).toString('hex')}`
  await admin((client) => client.query(`CREATE DATABASE "${name}" TEMPLATE template0`))
  t.after(() => admin((client) => client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)))
  return name
}

const fixture = async (t: TestContext, main: string) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `Team data ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Tables' } })
  const teams = [
    await prisma.team.create({ data: { name: 'Tables one', projectId: project.id } }),
    await prisma.team.create({ data: { name: 'Tables two', projectId: project.id } }),
  ]
  const base = resolveTeamDataSettings({ database, teamData: DEFAULT_TEAM_DATA_CONFIG })
  const settings: TeamDataSettings = {
    ...base,
    servers: new Map([...base.servers].map(([key, server]) => [key, { ...server, protectedDatabases: [main] }])),
  }
  const connections = createTeamDataConnections({
    config: { database, teamData: DEFAULT_TEAM_DATA_CONFIG }, prisma, encryptionKeyRing: ring, settings,
  })
  t.after(async () => {
    await connections.close()
    for (const team of teams) await dropTeamDatabase(connections, team.id)
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const teamLogin = async (teamId: string) => {
    const row = await prisma.teamDatabase.findUniqueOrThrow({ where: { teamId } })
    return {
      login: row.roleName,
      password: openSecret(ring, row.roleSecret, TEAM_DATABASE_ROLE_SECRET_PURPOSE),
      databaseName: row.databaseName,
    }
  }
  return { connections, teamIds: teams.map((team) => team.id), teamLogin }
}

dbTest('creating team databases keeps an existing login connecting and refuses only team roles', async (t) => {
  const main = await scratchMain(t)
  const existing = await ordinaryLogin(t, 'nt_login')
  const f = await fixture(t, main)
  assert.equal(await publicMayConnect(main), true)
  assert.equal(await connects(existing.login, existing.password, main), true)

  await ensureTeamDatabase(f.connections, f.teamIds[0]!)
  const first = await f.teamLogin(f.teamIds[0]!)
  assert.equal(await publicMayConnect(main), false)
  assert.equal(await connects(existing.login, existing.password, main), true)
  assert.equal(await connects(first.login, first.password, first.databaseName), true)
  assert.equal(await connects(first.login, first.password, main), false)

  // The second team database changes nothing about who reaches the main one.
  const afterFirst = await accessList(main)
  await ensureTeamDatabase(f.connections, f.teamIds[1]!)
  const second = await f.teamLogin(f.teamIds[1]!)
  assert.equal(await accessList(main), afterFirst)
  assert.equal(await connects(existing.login, existing.password, main), true)
  assert.equal(await connects(second.login, second.password, second.databaseName), true)
  assert.equal(await connects(second.login, second.password, main), false)
  assert.equal(await connects(first.login, first.password, main), false)
})

dbTest('the step is repeatable, and a database that is already closed is left as it is', async (t) => {
  const main = await scratchMain(t)
  const existing = await ordinaryLogin(t, 'nt_login')
  await admin((client) => protectMainDatabase(client, main))
  const once = await accessList(main)
  assert.equal(await publicMayConnect(main), false)
  assert.equal(await connects(existing.login, existing.password, main), true)

  await admin((client) => protectMainDatabase(client, main))
  assert.equal(await accessList(main), once)
  assert.equal(await connects(existing.login, existing.password, main), true)

  // A login made after the database was closed was never given access; a later run must not hand it any.
  const late = await ordinaryLogin(t, 'nt_late')
  await admin((client) => protectMainDatabase(client, main))
  assert.equal(await accessList(main), once)
  assert.equal(await connects(late.login, late.password, main), false)
  assert.equal(await connects(existing.login, existing.password, main), true)
})

dbTest('a server that does not hold the named database is left alone', async () => {
  await admin((client) => protectMainDatabase(client, `nt_missing_${randomBytes(6).toString('hex')}`))
})
