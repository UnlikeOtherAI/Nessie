import { configuredWorkerSweeps } from './sweeps/configured.js'
import { mechanicalWorkerSweeps } from './sweeps/mechanical.js'
import { workerControlSweeps } from './sweeps/control.js'
import { startClaimedControlSweeps, startClaimedTeamSweeps } from './sweeps/runtime.js'
import type { WorkerSweepDeps } from './worker-runtime-types.js'

/** Discovery is fixed metadata-only work; each continuation gets its own original-team receipt. */
export const startWorkerSweeps = (deps: WorkerSweepDeps): { stop: () => void } => {
  const stopTeam = startClaimedTeamSweeps(deps.dispatchRuntime,
    [...configuredWorkerSweeps(deps), ...mechanicalWorkerSweeps(deps)], deps.abortSignal)
  const stopControl = startClaimedControlSweeps(deps.dispatchRuntime,
    workerControlSweeps(deps), deps.abortSignal)
  return { stop: () => { stopTeam(); stopControl() } }
}
