import { listIncrementalPollingConnectors } from '@nessie/comms-connect'
import { COMMS_ENDPOINT_SWEEP_TOPIC } from '@nessie/schemas'
import { captureWorkerFault } from './instrument.js'
import { enqueueCommsIncrementalSweep, enqueueCommsSubscriptionsRenew, enqueueQueueJob } from './queue.js'
import type { WorkerSweepDeps } from './worker-runtime-types.js'

export const startWorkerCommsSweeps = ({ abortSignal, prisma }: WorkerSweepDeps): (() => void) => {
  // Enqueue the communications subscription-renewal sweep on a fixed cadence.
  // The idempotency key is bucketed to the interval so multiple worker replicas
  // ticking together enqueue at most one sweep per window.
  const COMMS_RENEW_INTERVAL_MS = 5 * 60 * 1000
  const commsRenewInterval = setInterval(async () => {
    if (abortSignal.aborted) {
      return
    }

    try {
      const bucket = Math.floor(Date.now() / COMMS_RENEW_INTERVAL_MS)
      await enqueueCommsSubscriptionsRenew(
        prisma,
        {},
        `comms-subscriptions-renew:${bucket}`,
      )
    } catch (error) {
      captureWorkerFault(error, 'sweep', 'comms_renew_failed')
      console.error('[worker.comms-renew] enqueue failed', error)
    }
  }, COMMS_RENEW_INTERVAL_MS)

  // Explicit connector opt-in keeps webhook-backed providers out of this
  // reconciliation path; distinct per-provider buckets honour their cadence.
  const COMMS_INCREMENTAL_SWEEP_INTERVAL_MS = 60 * 1000
  const commsIncrementalSweepInterval = setInterval(async () => {
    if (abortSignal.aborted) return
    try {
      const now = Date.now()
      for (const polling of listIncrementalPollingConnectors()) {
        const bucket = Math.floor(now / polling.intervalMs)
        await enqueueCommsIncrementalSweep(
          prisma,
          { provider: polling.provider, bucket },
          `comms-incremental-sweep:${polling.provider}:${bucket}:start`,
        )
      }
    } catch (error) {
      captureWorkerFault(error, 'sweep', 'comms_incremental_sweep_failed')
      console.error('[worker.comms-incremental-sweep] enqueue failed', error)
    }
  }, COMMS_INCREMENTAL_SWEEP_INTERVAL_MS)

  // The enrolled shared-mailbox lane shares this queue cadence but has its own
  // receive-only endpoint identity and named monitor admission.
  const COMMS_ENDPOINT_SWEEP_INTERVAL_MS = 60 * 1000
  const commsEndpointSweepInterval = setInterval(async () => {
    if (abortSignal.aborted) return
    try {
      const bucket = Math.floor(Date.now() / COMMS_ENDPOINT_SWEEP_INTERVAL_MS)
      await enqueueQueueJob(prisma, {
        topic: COMMS_ENDPOINT_SWEEP_TOPIC,
        payload: { bucket },
        idempotencyKey: `comms-endpoint-sweep:${bucket}:start`,
      })
    } catch (error) {
      captureWorkerFault(error, 'sweep', 'comms_endpoint_sweep_failed')
      console.error('[worker.comms-endpoint-sweep] enqueue failed', error)
    }
  }, COMMS_ENDPOINT_SWEEP_INTERVAL_MS)

  return () => {
    clearInterval(commsRenewInterval)
    clearInterval(commsIncrementalSweepInterval)
    clearInterval(commsEndpointSweepInterval)
  }
}
