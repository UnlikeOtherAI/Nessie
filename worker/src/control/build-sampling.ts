import { withSweepLock } from '@nessie/db'
import { sampleBuilds } from '@nessie/executor-manage'
import { wakeForBuild } from './build-revision-wake.js'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'

export const startBuildSampling = (deps: WorkerSweepDeps) => {
  if (!process.env.NESSIE_BUILDERELLA_CONFIG) return () => {}
  let running = false
  let lastReconcile = 0
  const timer = setInterval(() => {
    if (running || deps.abortSignal.aborted) return
    running = true
    void withSweepLock(deps.pool, 'dev-builderella-samples', async () => {
      const reconcile = Date.now() - lastReconcile >= 30_000
      if (reconcile) lastReconcile = Date.now()
      await sampleBuilds(deps.prisma, reconcile ? (config, binding, job, fleet) =>
        wakeForBuild(deps.prisma, config, binding, job, fleet, { admission: deps.humanAuthorityAdmission }) : undefined)
    })
      .catch(() => console.warn('[worker.builderella] Could not refresh build measurements.'))
      .finally(() => { running = false })
  }, 5000)
  timer.unref?.()
  return () => clearInterval(timer)
}
