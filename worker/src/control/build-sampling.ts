import { withSweepLock } from '@nessie/db'
import { sampleBuilds } from '@nessie/executor-manage'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'

export const startBuildSampling = (deps: WorkerSweepDeps) => {
  if (!process.env.NESSIE_BUILDERELLA_CONFIG) return () => {}
  let running = false
  const timer = setInterval(() => {
    if (running || deps.abortSignal.aborted) return
    running = true
    void withSweepLock(deps.pool, 'dev-builderella-samples', () => sampleBuilds(deps.prisma))
      .catch(() => console.warn('[worker.builderella] Could not refresh build measurements.'))
      .finally(() => { running = false })
  }, 5000)
  timer.unref?.()
  return () => clearInterval(timer)
}
