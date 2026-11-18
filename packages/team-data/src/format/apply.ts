import { teamDatabaseRefusal } from '../errors.js'
import type { TeamDbClient } from '../types.js'
import { TEAM_DATA_FORMAT_MIGRATIONS, TEAM_DATA_FORMAT_VERSION } from './migrations.js'

/** Advisory locks are per database, so one constant key serialises format work inside each team database. */
const FORMAT_LOCK_KEY = 7_413_120_001

export type TeamDataFormatState = { version: number; minReaderVersion: number }

const metaNumber = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error('[team-data] td.meta holds a malformed format version')
  }
  return value
}

/** The database's format, or version 0 when it has no bookkeeping yet. */
export const readTeamDataFormat = async (client: TeamDbClient): Promise<TeamDataFormatState> => {
  const present = await client.query<{ present: boolean }>(
    'SELECT to_regclass(\'td.meta\') IS NOT NULL AS present',
  )
  if (!present.rows[0]?.present) return { version: 0, minReaderVersion: 0 }
  const rows = await client.query<{ key: string; value: unknown }>(
    'SELECT key, value FROM td.meta WHERE key IN (\'format_version\', \'min_reader_version\')',
  )
  const byKey = new Map(rows.rows.map((row) => [row.key, row.value]))
  return {
    version: byKey.has('format_version') ? metaNumber(byKey.get('format_version')) : 0,
    minReaderVersion: byKey.has('min_reader_version') ? metaNumber(byKey.get('min_reader_version')) : 0,
  }
}

const assertReadable = (state: TeamDataFormatState): void => {
  // A newer build raised the floor past what this build can read: answer
  // unavailable and write nothing, rather than misread its bookkeeping.
  if (state.minReaderVersion > TEAM_DATA_FORMAT_VERSION) throw teamDatabaseRefusal('database_unavailable')
}

/**
 * Bring a team database's bookkeeping up to this build's format, in one
 * transaction under a transaction-scoped advisory lock, so two processes
 * opening the same database at once apply each step once. Runs on a
 * connection that is not inside a transaction. Answers the format the
 * database is at afterwards, which may be newer than this build's.
 */
export const applyTeamDataFormat = async (client: TeamDbClient): Promise<TeamDataFormatState> => {
  const before = await readTeamDataFormat(client)
  assertReadable(before)
  if (before.version >= TEAM_DATA_FORMAT_VERSION) return before
  await client.query('BEGIN')
  try {
    await client.query('SELECT pg_advisory_xact_lock($1)', [FORMAT_LOCK_KEY])
    const current = await readTeamDataFormat(client)
    assertReadable(current)
    let minReaderVersion = current.minReaderVersion
    for (const migration of TEAM_DATA_FORMAT_MIGRATIONS) {
      if (migration.version <= current.version) continue
      for (const statement of migration.statements) await client.query(statement)
      minReaderVersion = Math.max(minReaderVersion, migration.minReaderVersion)
    }
    const version = Math.max(current.version, TEAM_DATA_FORMAT_VERSION)
    await client.query(
      `INSERT INTO td.meta (key, value)
       VALUES ('format_version', to_jsonb($1::int)), ('min_reader_version', to_jsonb($2::int))
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [version, minReaderVersion],
    )
    await client.query('COMMIT')
    return { version, minReaderVersion }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  }
}
