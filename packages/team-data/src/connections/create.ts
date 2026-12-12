import { createHash } from 'node:crypto'
import { Client } from 'pg'
import type { PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { openSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import { TABLE_FIXED_LIMITS } from '@nessie/schemas'

import { teamDatabaseRefusal } from '../errors.js'
import { applyTeamDataFormat } from '../format/apply.js'
import { TEAM_DATA_FORMAT_VERSION } from '../format/migrations.js'
import { serverFor } from '../placement/admin.js'
import { TEAM_DATABASE_ROLE_SECRET_PURPOSE } from '../placement/ensure.js'
import { isConnectionFailure } from '../placement/failure.js'
import { readPlacementRow, toPlacement } from '../placement/record.js'
import { resolveTeamDataSettings, teamConnectionAddress } from '../placement/servers.js'
import type { TeamDataConnections, TeamDataMode, TeamDataSettings, TeamDbSession } from '../types.js'
import { createTeamConnectionPool, type TeamConnectionPool } from './pool.js'

export type CreateTeamDataConnectionsInput = {
  config: Pick<NessieConfig, 'database' | 'teamData'>
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  /** Test seams: resolved settings, and how long a request past the cap waits. */
  settings?: TeamDataSettings
  poolWaitMs?: number
  poolIdleMs?: number
}

const isStatementTimeout = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '57014'

const runInTeamDatabase = async <T>(
  connections: TeamDataConnections,
  pool: TeamConnectionPool,
  teamId: string,
  mode: TeamDataMode,
  fn: (session: TeamDbSession) => Promise<T>,
): Promise<T> => {
  // Every connection is resolved through the placement row; nothing builds a team address otherwise.
  const row = await readPlacementRow(connections, teamId)
  if (!row) throw teamDatabaseRefusal('not_available')
  if (row.state === 'provisioning') throw teamDatabaseRefusal('database_being_created')
  if (row.state === 'failed' || row.state === 'archived') throw teamDatabaseRefusal('database_unavailable')
  if (row.state === 'moving' && mode === 'write') throw teamDatabaseRefusal('database_moving')
  const server = serverFor(connections, row.serverKey)
  if (!server || !row.roleSecret) throw teamDatabaseRefusal('database_unavailable')
  const secretTag = createHash('sha256').update(row.roleSecret).digest('hex').slice(0, 16)
  const connection = await pool.acquire({
    teamId,
    key: `${row.serverKey}|${row.databaseName}|${secretTag}`,
    open: async () => {
      const password = openSecret(connections.encryptionKeyRing, row.roleSecret, TEAM_DATABASE_ROLE_SECRET_PURPOSE)
      const client = new Client({ application_name: 'nessie-team-data',
        connectionString: teamConnectionAddress(server, row, password) })
      client.on('error', () => undefined)
      try {
        await client.connect()
      } catch (error) {
        await client.end().catch(() => undefined)
        throw teamDatabaseRefusal('database_unavailable', { cause: error })
      }
      return client
    },
  })
  let discard = false
  try {
    const { client } = connection
    // Before the first use of a connection, and whenever the row is behind this build.
    if (!connection.formatChecked || row.formatVersion < TEAM_DATA_FORMAT_VERSION) {
      const format = await applyTeamDataFormat(client)
      connection.formatChecked = true
      if (format.version > row.formatVersion) {
        await connections.prisma.teamDatabase.updateMany({ where: { teamId, formatVersion: { lt: format.version } },
          data: { formatVersion: format.version } })
      }
    }
    await client.query(mode === 'read' ? 'BEGIN TRANSACTION READ ONLY' : 'BEGIN')
    try {
      // "A query cannot write" is enforced by Postgres, not only by the compiler.
      if (mode === 'read') await client.query(`SET LOCAL statement_timeout = '${TABLE_FIXED_LIMITS.queryTimeoutMs}ms'`)
      const result = await fn({ client, teamId, mode, placement: toPlacement(row) })
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {
        discard = true
      })
      if (mode === 'read' && isStatementTimeout(error)) throw teamDatabaseRefusal('query_too_slow', { cause: error })
      throw error
    }
  } catch (error) {
    if (isConnectionFailure(error)) discard = true
    throw error
  } finally {
    pool.release(connection, discard)
  }
}

/**
 * The process's team-database connections, built once by the API and the
 * worker and closed in their drain. At most `NESSIE_TEAM_DATA_POOL_MAX`
 * connections are open at once, across every team.
 * docs/plans/2026-11-17-team-databases/storage.md → "Connections"
 */
export const createTeamDataConnections = (
  input: CreateTeamDataConnectionsInput,
): TeamDataConnections & { readonly poolStats: () => { open: number; idle: number; waiting: number } } => {
  const settings = input.settings ?? resolveTeamDataSettings(input.config)
  const pool = createTeamConnectionPool({ max: settings.poolMax, waitMs: input.poolWaitMs, idleMs: input.poolIdleMs })
  const connections: TeamDataConnections & { readonly poolStats: () => ReturnType<TeamConnectionPool['stats']> } = {
    settings,
    prisma: input.prisma,
    encryptionKeyRing: input.encryptionKeyRing,
    withTeamDatabase: (teamId, mode, fn) => runInTeamDatabase(connections, pool, teamId, mode, fn),
    forgetTeam: async (teamId) => pool.forget(teamId),
    close: () => pool.close(),
    poolStats: () => pool.stats(),
  }
  return connections
}
