import { withSweepLock, type SweepLockPool } from '@nessie/db'
import { purgeTeamDatabases, TEAM_DATA_PURGE_JOB, type TeamDataConnections } from '@nessie/team-data'

// The daily `team-data.purge` job (docs/plans/2026-11-17-team-databases/storage.md
// → "Undo"). It ticks hourly under the sweep lock; each team database claims
// its own day inside itself, so a tick that finds nothing due costs one
// statement per database and the work never runs twice.
const TICK_MS = 60 * 60_000

export const startTeamDataPurgeSweep = (deps: {
  teamData: TeamDataConnections; pool: SweepLockPool; abortSignal: AbortSignal
}): { stop: () => void } => {
  if (!deps.teamData.settings.enabled) return { stop: () => undefined }
  let running = false
  const tick = () => {
    if (running || deps.abortSignal.aborted) return
    running = true
    void withSweepLock(deps.pool, TEAM_DATA_PURGE_JOB, () =>
      purgeTeamDatabases(deps.teamData, { signal: deps.abortSignal }))
      .catch((error: unknown) => {
        console.warn('[worker.team-data-purge] retry next tick', { kind: error instanceof Error ? error.name : 'unknown' })
      })
      .finally(() => { running = false })
  }
  const timer = setInterval(tick, TICK_MS)
  timer.unref()
  tick()
  return { stop: () => clearInterval(timer) }
}
