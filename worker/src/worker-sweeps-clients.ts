import { captureWorkerFault } from './instrument.js'
import type { PrismaClient } from '@prisma/client'
import { COMMS_META_VERIFY_SWEEP_TOPIC } from '@nessie/schemas'

import { enqueueQueueJob } from './queue.js'

export const COMMS_META_VERIFY_SWEEP_INTERVAL_MS = 15 * 60 * 1000

/**
 * Every 15 minutes, one verify sweep per bucket for the whole deployment: the
 * bucketed idempotency key is the claim, so N workers ticking their own
 * interval queue it once (horizontal-scaling invariants 2 and 3). Nothing is
 * queued when Meta is not configured.
 */
export const startClientsSweeps = (deps: {
  prisma: PrismaClient
  abortSignal: AbortSignal
  metaConfigured: boolean
}): { stop: () => void } => {
  if (!deps.metaConfigured) return { stop: () => undefined }
  const timer = setInterval(() => {
    if (deps.abortSignal.aborted) return
    const bucket = Math.floor(Date.now() / COMMS_META_VERIFY_SWEEP_INTERVAL_MS)
    void enqueueQueueJob(deps.prisma, {
      topic: COMMS_META_VERIFY_SWEEP_TOPIC,
      payload: { bucket },
      idempotencyKey: `comms-meta-verify-sweep:${bucket}`,
    }).catch((error: unknown) => {
      captureWorkerFault(error, 'sweep', 'meta_verify_enqueue_failed')
      console.error('[worker.comms-meta-verify-sweep] enqueue failed', error)
    })
  }, COMMS_META_VERIFY_SWEEP_INTERVAL_MS)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}
