import { registerExecutionRunners } from '../control/execution/runners.js'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'
import type { ControlSweep } from './runtime.js'

/** Fixed control services never hydrate Team content or install product authority. */
export const workerControlSweeps = (deps: WorkerSweepDeps): readonly ControlSweep[] => {
  const { dispatchRuntime: runtime, controlServices: services } = deps
  const configured = Number(process.env.NESSIE_REGISTRY_SYNC_SWEEP_MS)
  const registryCadence = Number.isFinite(configured) && configured >= 1_000 ? configured : 30 * 60_000
  return [
    { kind: 'runner_registration', intervalMs: 30_000, run: async () => {
      await registerExecutionRunners(runtime)
      await runtime.heartbeatOwnRunner()
    } },
    { kind: 'stale_runner_reap', intervalMs: 15_000, run: () => runtime.expireStaleRunner() },
    { kind: 'registry_sync', intervalMs: registryCadence, run: () => services.registrySync() },
    { kind: 'membership_domain_revalidate', intervalMs: 60_000,
      enabled: deps.automaticMembershipEnabled, run: () => services.membershipDomainRevalidate() },
    { kind: 'membership_reconciliation_resume', intervalMs: 60_000,
      enabled: deps.automaticMembershipEnabled, run: () => services.membershipReconciliationResume() },
  ]
}
