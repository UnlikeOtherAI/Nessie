import {
  createWorkerMechanicalServices, retireExpiredRefreshFamilies, withoutTeamAuthority,
  type EncryptionKeyRing, type WorkerDispatchRuntime,
} from '@nessie/runtime'
import { createApiOriginalBrowserTeardown } from './original-browser-teardown.js'

/** Expiry is fixed SQL work under this process's original live BOOT and current tick. */
export const runRefreshCredentialSweep = async (runtime: WorkerDispatchRuntime): Promise<void> =>
  runtime.runControlTick('expired_refresh_retirement', () => retireExpiredRefreshFamilies(runtime))

/** No detached Prisma caller, cutoff, person, Team, target or content body is admitted here. */
export const startApiMaintenance = (
  runtime: WorkerDispatchRuntime, keyRing: EncryptionKeyRing,
): (() => Promise<void>) => {
  const services = createWorkerMechanicalServices(runtime)
  const browser = createApiOriginalBrowserTeardown(runtime, keyRing)
  const tasks = [
    { kind: 'api_approval_expiry', period: 60_000, run: () =>
      runtime.runTeamSweep('api_approval_expiry', async () => { await services.reduceApprovalExpiry() }) },
    { kind: 'api_agent_card_expiry', period: 60_000, run: () =>
      runtime.runTeamSweep('api_agent_card_expiry', async (target) => {
        if (target.sourceVariant === 'temporary_login') await browser.stopExpiredPersonalLogin()
        else await services.reduceAgentCardExpiry()
      }) },
    { kind: 'api_push_presence_expiry', period: 300_000, run: () =>
      runtime.runTeamSweep('api_push_presence_expiry', async () => { await services.reducePushPresenceExpiry() }) },
    { kind: 'api_local_inference_expiry', period: 300_000, run: () =>
      runtime.runTeamSweep('api_local_inference_expiry', async () => { await services.reduceLocalInferenceExpiry() }) },
    { kind: 'import_staging_expiry', period: 60_000, run: () =>
      runtime.runTeamSweep('import_staging_expiry', async () => { await services.reduceImportStagingExpiry() }) },
    { kind: 'learning_callback_expiry', period: 60_000, run: () =>
      runtime.runTeamSweep('learning_callback_expiry', async () => { await services.pruneOriginalLearningCallback() }) },
    { kind: 'expired_refresh_retirement', period: 300_000, run: () => runRefreshCredentialSweep(runtime) },
  ] as const
  const active = new Set<Promise<void>>()
  let stopping = false
  const timers = tasks.map((task) => {
    let busy = false
    const timer = withoutTeamAuthority(() => setInterval(() => {
      if (stopping || busy) return
      busy = true
      const work = withoutTeamAuthority(task.run).catch(() => {
        console.error(`[${task.kind}] Original maintenance did not complete.`)
      }).finally(() => { busy = false; active.delete(work) })
      active.add(work)
    }, task.period))
    timer.unref()
    return timer
  })
  let closing: Promise<void> | undefined
  return () => closing ??= (async () => {
    stopping = true
    for (const timer of timers) clearInterval(timer)
    await Promise.all(active)
  })()
}
