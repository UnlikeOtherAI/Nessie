import { captureWorkerFault } from './instrument.js'
import { maybeSyncRegistry } from './control/registry-sync-sweep.js'
import type { WorkerSweepDeps } from './worker-runtime-types.js'

export const startRegistrySyncSweep = ({ prisma, pool }: WorkerSweepDeps): (() => void) => {
  // Apps catalogue registry sync. `maybeSyncRegistry` takes the
  // `mcp-registry-sync` advisory lock — a session lock on a connection out of
  // the pool below, held for the whole walk — and self-gates on the last
  // completed run
  // (6h window, `NESSIE_REGISTRY_SYNC_INTERVAL_MS`), so a restart or a frequent
  // poll never triggers a fresh multi-minute walk — the poll only asks "is one
  // due?". The lock is what makes that decision cluster-wide, so there is
  // nothing left for this file to guard, and no post-startup kick: every
  // replica firing one 60 s after boot was N walks per scale-out (audit 5.9),
  // and an empty store is filled by the first tick instead.
  //
  // Guard a bad env value: an unparseable NESSIE_REGISTRY_SYNC_SWEEP_MS would
  // otherwise become a NaN delay (a hot 1ms loop), so fall back to 30 minutes.
  const registrySyncSweepMs = (() => {
    const fromEnv = Number(process.env.NESSIE_REGISTRY_SYNC_SWEEP_MS)
    return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 30 * 60 * 1000
  })()
  const registrySyncSweepInterval = setInterval(() => {
    void maybeSyncRegistry(prisma, pool).catch((error: unknown) => {
      captureWorkerFault(error, 'sweep', 'registry_sync_failed')
      console.error('[worker.registry-sync] failed', error)
    })
  }, registrySyncSweepMs)

  return () => clearInterval(registrySyncSweepInterval)
}
