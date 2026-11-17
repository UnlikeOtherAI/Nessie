import { Client } from 'pg'
import { sealSecret } from '@nessie/runtime'
import type { TeamDatabase } from '@prisma/client'
import type { TeamDatabaseFailureCode } from '@nessie/schemas'

import { isTeamDataRefusal, teamDatabaseRefusal } from '../errors.js'
import { applyTeamDataFormat } from '../format/apply.js'
import { quoteIdent } from '../identifiers.js'
import type { TeamDataConnections, TeamDataPlacement, TeamDataServerSettings } from '../types.js'
import { serverFor, withTeamAdminLock } from './admin.js'
import { classifyTeamDatabaseFailure } from './failure.js'
import { teamDatabaseNames, type TeamDatabaseNames } from './names.js'
import { readPlacementRow, toPlacement } from './record.js'
import { newTeamRolePassword, scramVerifier } from './scram.js'
import { teamConnectionAddress } from './servers.js'

/** The sealing purpose of `TeamDatabase.roleSecret`. */
export const TEAM_DATABASE_ROLE_SECRET_PURPOSE = 'team-data.role'

/** A failed database is retried at most this often per team. */
export const ENSURE_RETRY_AFTER_MS = 30_000

const ROLE_CONNECTION_LIMIT = 8

type Clock = { now?: () => Date }

const markFailed = async (
  connections: TeamDataConnections,
  teamId: string,
  failureCode: TeamDatabaseFailureCode,
): Promise<void> => {
  await connections.prisma.teamDatabase.updateMany({ where: { teamId, state: { in: ['provisioning', 'failed'] } },
    data: { state: 'failed', failureCode } })
}

/** Step 5: the role, with a fresh password whether it is new or adopted. */
const ensureRole = async (admin: Client, names: TeamDatabaseNames, password: string): Promise<void> => {
  const role = quoteIdent(names.roleName)
  const verifier = scramVerifier(password)
  const existing = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [names.roleName])
  // A password cannot be a bound parameter in DDL; the verifier's grammar is checked by `scramVerifier`.
  await admin.query(existing.rowCount
    ? `ALTER ROLE ${role} WITH LOGIN CONNECTION LIMIT ${ROLE_CONNECTION_LIMIT} PASSWORD '${verifier}'`
    : `CREATE ROLE ${role} LOGIN CONNECTION LIMIT ${ROLE_CONNECTION_LIMIT} PASSWORD '${verifier}'`)
}

/** Step 6: the database, owned by the role, closed to everyone else. A duplicate is success. */
const ensureDatabase = async (admin: Client, names: TeamDatabaseNames): Promise<void> => {
  const database = quoteIdent(names.databaseName)
  const role = quoteIdent(names.roleName)
  const existing = await admin.query<{ owner: string }>(
    'SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1', [names.databaseName])
  if (!existing.rows[0]) {
    try {
      await admin.query(`CREATE DATABASE ${database} OWNER ${role} TEMPLATE template0 ENCODING 'UTF8'`)
    } catch (error) {
      if ((error as { code?: unknown }).code !== '42P04') throw error
    }
  } else if (existing.rows[0].owner !== names.roleName) {
    await admin.query(`ALTER DATABASE ${database} OWNER TO ${role}`)
  }
  await admin.query(`REVOKE CONNECT ON DATABASE ${database} FROM PUBLIC`)
  await admin.query(`ALTER DATABASE ${database} SET statement_timeout = '15s'`)
  await admin.query(`ALTER DATABASE ${database} SET idle_in_transaction_session_timeout = '30s'`)
}

/** Step 7: a team role may not connect to the main database. The owner keeps its own access. */
const protectMainDatabases = async (admin: Client, server: TeamDataServerSettings): Promise<void> => {
  for (const name of server.protectedDatabases) {
    // The main database's name comes from configuration, not the physical grammar, so the server quotes it.
    const statement = await admin.query<{ sql: string }>(
      'SELECT format(\'REVOKE CONNECT ON DATABASE %I FROM PUBLIC\', $1::text) AS sql', [name])
    await admin.query(statement.rows[0]!.sql)
  }
}

/** Step 8: the bookkeeping, applied as the team role inside its own database. */
const applyFormatAsRole = async (
  server: TeamDataServerSettings,
  names: TeamDatabaseNames,
  password: string,
): Promise<number> => {
  const client = new Client({ connectionString: teamConnectionAddress(server, names, password),
    application_name: 'nessie-team-data' })
  client.on('error', () => undefined)
  await client.connect()
  try {
    return (await applyTeamDataFormat(client)).version
  } finally {
    await client.end().catch(() => undefined)
  }
}

const provision = async (
  connections: TeamDataConnections,
  row: TeamDatabase,
  server: TeamDataServerSettings,
  now: () => Date,
): Promise<TeamDataPlacement> => withTeamAdminLock(server, row.teamId, async (admin) => {
  // Step 4: the request ahead of this one may have finished the work.
  const current = await readPlacementRow(connections, row.teamId)
  if (!current) throw teamDatabaseRefusal('database_unavailable')
  if (current.state === 'ready' || current.state === 'moving') return toPlacement(current)
  await connections.prisma.teamDatabase.update({ where: { teamId: row.teamId },
    data: { state: 'provisioning', failureCode: null } })
  const names = { databaseName: current.databaseName, roleName: current.roleName }
  const password = newTeamRolePassword()
  await ensureRole(admin, names, password)
  await ensureDatabase(admin, names)
  await protectMainDatabases(admin, server)
  const formatVersion = await applyFormatAsRole(server, names, password)
  // Step 9.
  const ready = await connections.prisma.teamDatabase.update({ where: { teamId: row.teamId }, data: {
    state: 'ready', formatVersion, readyAt: now(), failureCode: null,
    roleSecret: sealSecret(connections.encryptionKeyRing, password, TEAM_DATABASE_ROLE_SECRET_PURPOSE),
  } })
  await connections.forgetTeam(row.teamId)
  return toPlacement(ready)
})

/**
 * Make sure the team has a database, creating it on first use. Called by
 * every operation that needs one to exist (creating a table, starting an
 * import); reads never call it. Every step tolerates what an earlier attempt
 * left, so a retry, a race and a restore converge on the same database.
 *
 * Throws `database_being_created` when another request holds the work past
 * 20 seconds, and `database_unavailable` when creation failed (the row keeps
 * the reason; the next call retries, at most every 30 seconds).
 * docs/plans/2026-11-17-team-databases/storage.md → "Automatic creation"
 */
export const ensureTeamDatabase = async (
  connections: TeamDataConnections,
  teamId: string,
  clock: Clock = {},
): Promise<TeamDataPlacement> => {
  const now = clock.now ?? (() => new Date())
  const names = teamDatabaseNames(teamId)
  let row = await readPlacementRow(connections, teamId)
  if (row?.state === 'ready' || row?.state === 'moving') return toPlacement(row)
  if (row?.state === 'archived') throw teamDatabaseRefusal('database_unavailable')
  if (row?.state === 'failed' && now().getTime() - row.updatedAt.getTime() < ENSURE_RETRY_AFTER_MS) {
    throw teamDatabaseRefusal('database_unavailable')
  }
  if (!row) {
    const team = await connections.prisma.team.findUnique({ where: { id: teamId },
      select: { project: { select: { organizationId: true } } } })
    if (!team) throw teamDatabaseRefusal('not_available')
    // Step 2. The secret is sealed when the role has its password (step 9).
    await connections.prisma.teamDatabase.createMany({ skipDuplicates: true, data: [{
      teamId, organizationId: team.project.organizationId, serverKey: connections.settings.newOn,
      databaseName: names.databaseName, roleName: names.roleName, roleSecret: '',
    }] })
    row = await readPlacementRow(connections, teamId)
    if (!row) throw teamDatabaseRefusal('database_unavailable')
  }
  const server = serverFor(connections, row.serverKey)
  if (!server) {
    await markFailed(connections, teamId, 'unknown')
    throw teamDatabaseRefusal('database_unavailable')
  }
  try {
    return await provision(connections, row, server, now)
  } catch (error) {
    if (isTeamDataRefusal(error, 'database_being_created')) throw error
    await markFailed(connections, teamId, classifyTeamDatabaseFailure(error))
    throw teamDatabaseRefusal('database_unavailable', { cause: error })
  }
}
