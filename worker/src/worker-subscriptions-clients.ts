import { createMetaGraphClient, readMetaAppConfig } from '@nessie/comms-meta'
import {
  COMMS_META_HISTORY_TOPIC,
  COMMS_META_VERIFY_SWEEP_TOPIC,
  COMMS_META_VERIFY_TOPIC,
  COMMS_META_WEBHOOK_TOPIC,
  CommsMetaHistoryJobPayloadSchema,
  CommsMetaVerifyJobPayloadSchema,
  CommsMetaWebhookJobPayloadSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { importCommsMetaHistoryJob } from './control/comms-meta-history.js'
import { sweepCommsMetaConnections, verifyCommsMetaConnection } from './control/comms-meta-verify.js'
import { processCommsMetaWebhookJob, type CommsMetaJobDeps } from './control/comms-meta-webhook.js'
import type { WorkerIntegrationSubscriptionDeps } from './worker-runtime-types.js'

/** The verify sweep's payload: the 15-minute bucket its interval tick belongs to. */
export const CommsMetaVerifySweepJobPayloadSchema = z.object({ bucket: z.number().int().nonnegative() })

/**
 * Clients' Facebook and Instagram jobs. The Meta app is read once, here, and
 * its one Graph client serves every handler. Unconfigured, all four handlers
 * still subscribe — a queued job is then settled rather than left for ever —
 * and return without doing anything.
 */
export const registerWorkerClientsSubscriptions = (
  deps: Pick<WorkerIntegrationSubscriptionDeps, 'abortSignal' | 'encryptionKeyRing' | 'prisma' | 'subscribe'>,
): { metaConfigured: boolean } => {
  const { abortSignal, encryptionKeyRing, prisma, subscribe } = deps
  const state = readMetaAppConfig(process.env)
  if (state.status === 'partial') {
    console.warn(
      `[worker] Facebook and Instagram channels are off: ${state.missing.join(', ')} missing or invalid`,
    )
  }
  const jobDeps: CommsMetaJobDeps = {
    prisma,
    encryptionKeyRing,
    client: state.status === 'configured' ? createMetaGraphClient({ config: state.config }) : null,
  }

  subscribe(
    COMMS_META_WEBHOOK_TOPIC,
    async (job) => {
      await processCommsMetaWebhookJob(jobDeps, CommsMetaWebhookJobPayloadSchema.parse(job.payload))
    },
    { signal: abortSignal },
  )

  subscribe(
    COMMS_META_HISTORY_TOPIC,
    async (job) => {
      await importCommsMetaHistoryJob(jobDeps, CommsMetaHistoryJobPayloadSchema.parse(job.payload))
    },
    { signal: abortSignal },
  )

  subscribe(
    COMMS_META_VERIFY_SWEEP_TOPIC,
    async (job) => {
      if (!jobDeps.client) return
      const { bucket } = CommsMetaVerifySweepJobPayloadSchema.parse(job.payload)
      await sweepCommsMetaConnections(prisma, bucket)
    },
    { signal: abortSignal },
  )

  subscribe(
    COMMS_META_VERIFY_TOPIC,
    async (job) => {
      await verifyCommsMetaConnection(jobDeps, CommsMetaVerifyJobPayloadSchema.parse(job.payload))
    },
    { signal: abortSignal },
  )

  return { metaConfigured: jobDeps.client !== null }
}
