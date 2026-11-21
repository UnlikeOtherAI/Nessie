import { dispatchTableImports } from '../transfer/dispatch.js'
import type { TeamDataConnections } from '../types.js'
import { purgeExpired, type PurgeCounts } from './purge.js'

// The daily `team-data.purge` job: walk every ready team database and remove
// what its bin has held for more than 30 days. Each database is claimed inside
// itself (`td.meta.purged_at`), in the same transaction as its purge, so two
// instances never purge one database twice in a day, and a purge that fails
// leaves its claim unmade for the next tick.
// docs/plans/2026-11-17-team-databases/storage.md → "Undo"

export const TEAM_DATA_PURGE_JOB = 'team-data.purge'

/** A database purged less than this long ago is not claimed again. */
export const TEAM_DATA_PURGE_EVERY_MS = 20 * 3_600_000

export type PurgeWalk = { purged: number; skipped: number; failed: number; removed: PurgeCounts }

export const purgeTeamDatabases = async (
  connections: Pick<TeamDataConnections, 'prisma' | 'withTeamDatabase'>,
  options: { now?: () => Date; signal?: AbortSignal } = {},
): Promise<PurgeWalk> => {
  const now = options.now ?? (() => new Date())
  const walk: PurgeWalk = { purged: 0, skipped: 0, failed: 0,
    removed: { tables: 0, columns: 0, rows: 0, idempotency: 0 } }
  const databases = await connections.prisma.teamDatabase.findMany({
    where: { state: 'ready' }, select: { teamId: true }, orderBy: { teamId: 'asc' },
  })
  for (const { teamId } of databases) {
    if (options.signal?.aborted) break
    try {
      await connections.withTeamDatabase(teamId, 'write', session => dispatchTableImports(connections, session))
    } catch (error) {
      console.warn('[team-data.import] dispatch will retry', { teamId, kind: error instanceof Error ? error.name : 'unknown' })
    }
    try {
      const counts = await connections.withTeamDatabase(teamId, 'write', async (session) => {
        const at = now()
        const claimed = await session.client.query(
          `INSERT INTO td.meta (key, value) VALUES ('purged_at', to_jsonb($1::text))
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
            WHERE (td.meta.value #>> '{}')::timestamptz <= $2::timestamptz RETURNING 1`,
          [at.toISOString(), new Date(at.getTime() - TEAM_DATA_PURGE_EVERY_MS)])
        return claimed.rowCount === 0 ? null : purgeExpired(session, at)
      })
      if (!counts) {
        walk.skipped += 1
        continue
      }
      walk.purged += 1
      for (const key of ['tables', 'columns', 'rows', 'idempotency'] as const) walk.removed[key] += counts[key]
    } catch (error) {
      // One team's database must not stop the others; its claim rolled back, so the next tick retries it.
      walk.failed += 1
      console.warn('[team-data.purge] a team database was not purged', {
        teamId, kind: error instanceof Error ? error.name : 'unknown',
      })
    }
  }
  return walk
}
