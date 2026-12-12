import { Client } from 'pg'

import { teamDatabaseRefusal } from '../errors.js'
import type { TeamDataConnections, TeamDataServerSettings } from '../types.js'
import { isLockTimeout } from './failure.js'

/** How long a request waits for another one creating the same database before answering `database_being_created`. */
export const ENSURE_LOCK_WAIT_MS = 20_000

const lockName = (teamId: string): string => `nessie-team-data:${teamId}`

export const serverFor = (
  connections: Pick<TeamDataConnections, 'settings'>,
  serverKey: string,
): TeamDataServerSettings | undefined => connections.settings.servers.get(serverKey)

/**
 * Run `fn` on a fresh admin connection to one server, holding the team's
 * session advisory lock. Two racing requests queue on the lock; the second
 * finds the work done. Ending the connection releases the lock whatever
 * happened inside.
 */
export const withTeamAdminLock = async <T>(
  server: TeamDataServerSettings,
  teamId: string,
  fn: (admin: Client) => Promise<T>,
): Promise<T> => {
  const admin = new Client({ connectionString: server.adminUrl, application_name: 'nessie-team-data' })
  // A server that drops the connection mid-step must not crash the process.
  admin.on('error', () => undefined)
  await admin.connect()
  try {
    await admin.query(`SET lock_timeout = '${ENSURE_LOCK_WAIT_MS}ms'`)
    try {
      await admin.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockName(teamId)])
    } catch (error) {
      if (isLockTimeout(error)) throw teamDatabaseRefusal('database_being_created', { cause: error })
      throw error
    }
    await admin.query('SET lock_timeout = 0')
    return await fn(admin)
  } finally {
    await admin.end().catch(() => undefined)
  }
}
