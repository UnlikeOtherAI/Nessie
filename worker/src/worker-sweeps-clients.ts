import { captureWorkerFault } from './instrument.js'
import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission, PgRealtimeTransport } from '@nessie/runtime'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { publishClientsQuestionDelivery } from './control/clients-question-delivery.js'
import { COMMS_META_VERIFY_SWEEP_TOPIC } from '@nessie/schemas'

import { recoverClientsQuestionAnswers } from './control/clients-question-recovery.js'
import { startNewsletterSweep } from './control/newsletter/register.js'
import { startOutboxSweep } from './control/outbox/register.js'
import { startOutreachSweep } from './control/outreach/register.js'
import type { SweepLockPool } from '@nessie/db'
import { enqueueQueueJob } from './queue.js'
import { enqueueDueSalesClassifications } from './control/sales-lifecycle/queue.js'

export const COMMS_META_VERIFY_SWEEP_INTERVAL_MS = 15 * 60 * 1000

function startSalesClassificationSweep(deps: { prisma: PrismaClient; abortSignal: AbortSignal }) {
  let running = false
  const tick = async () => {
    if (running || deps.abortSignal.aborted) return
    running = true
    try { await enqueueDueSalesClassifications(deps.prisma) }
    catch { console.error('[worker.sales-lifecycle] queue recovery failed') }
    finally { running = false }
  }
  const timer = setInterval(() => { void tick() }, 10_000)
  timer.unref()
  void tick()
  return { stop: () => clearInterval(timer) }
}

/**
 * Every 15 minutes, one verify sweep per bucket for the whole deployment: the
 * bucketed idempotency key is the claim, so N workers ticking their own
 * interval queue it once (horizontal-scaling invariants 2 and 3). Nothing is
 * queued when Meta is not configured.
 */
const startMetaVerifySweep = (deps: { prisma: PrismaClient; abortSignal: AbortSignal }): { stop: () => void } => {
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

const startQuestionAnswerRecovery = (deps: {
  prisma: PrismaClient; abortSignal: AbortSignal; realtimeTransport: PgRealtimeTransport
  humanAuthorityAdmission: HumanAuthorityAdmission
  uoaAssuranceResolver?: import('@nessie/runtime').UoaAssuranceResolver
}) => {
  let running = false
  let cursor: string | null = null
  const tick = async () => {
    if (running || deps.abortSignal.aborted) return
    running = true
    try { cursor = await recoverClientsQuestionAnswers(deps.prisma, cursor,
      runId => publishClientsQuestionDelivery(deps.prisma, deps.realtimeTransport, runId),
      { humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver }) } catch (error) {
      console.error('[worker.clients-question-recovery] maintenance failed', error)
    } finally { running = false }
  }
  const timer = setInterval(() => { void tick() }, 60_000)
  timer.unref()
  void tick()
  return { stop: () => clearInterval(timer) }
}

/**
 * Clients' own timers: the Meta verify sweep where Meta is configured, and
 * the newsletter, outreach and Outbox sweeps.
 */
export const startClientsSweeps = (deps: {
  humanAuthorityAdmission: HumanAuthorityAdmission
  personDisplays: LivePersonDisplayResolver

  uoaAssuranceResolver?: import('@nessie/runtime').UoaAssuranceResolver
  pool: SweepLockPool
  prisma: PrismaClient
  encryptionSecret: EncryptionKeyRingInput
  abortSignal: AbortSignal
  metaConfigured: boolean
  realtimeTransport: PgRealtimeTransport
}): { stop: () => void } => {
  const sweeps = [
    startSalesClassificationSweep(deps),
    ...(deps.metaConfigured ? [startMetaVerifySweep(deps)] : []),
    startNewsletterSweep(deps),
    startOutreachSweep(deps),
    startOutboxSweep(deps),
    startQuestionAnswerRecovery(deps),
  ]
  return { stop: () => { for (const sweep of sweeps) sweep.stop() } }
}
