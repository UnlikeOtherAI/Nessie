import { bindServiceToWorkerClaims } from './authority/claim-services.js'
import { runClaimedTeamSweep, startClaimedTeamSweeps, type TeamSweep } from './sweeps/runtime.js'
import { createMetaGraphClient, readMetaAppConfig } from '@nessie/comms-meta'
import {
  COMMS_AGENT_WAKE_TOPIC,
  COMMS_META_HISTORY_TOPIC,
  COMMS_META_VERIFY_SWEEP_TOPIC,
  COMMS_META_VERIFY_TOPIC,
  COMMS_META_WEBHOOK_TOPIC,
  CommsAgentWakeJobPayloadSchema,
  CommsMetaHistoryJobPayloadSchema,
  CommsMetaVerifyJobPayloadSchema,
  CommsMetaWebhookJobPayloadSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { wakeClientsConversation } from './control/clients-reply-run.js'
import { importCommsMetaHistoryJob } from './control/comms-meta-history.js'
import { sweepCommsMetaConnections, verifyCommsMetaConnection } from './control/comms-meta-verify.js'
import { processCommsMetaWebhookJob, type CommsMetaJobDeps } from './control/comms-meta-webhook.js'
import type { WorkerIntegrationSubscriptionDeps } from './worker-runtime-types.js'

/** The verify sweep's payload: the 15-minute bucket its interval tick belongs to. */
export const CommsMetaVerifySweepJobPayloadSchema = z.object({ bucket: z.number().int().nonnegative() })

/**
 * Clients' Facebook and Instagram jobs. The Meta app is read once, here, and
 * its one Graph client serves every handler. Unconfigured, the four Meta
 * handlers still subscribe — a queued job is then settled rather than left for
 * ever — and return without doing anything. The agent wake needs no client.
 */
export const registerWorkerClientsSubscriptions = (
  deps: Pick<WorkerIntegrationSubscriptionDeps, 'abortSignal' | 'encryptionKeyRing' | 'prisma' | 'subscribe' | 'subscribeControlTick' | 'dispatchRuntime'>,
): { metaConfigured: boolean; stop: () => void } => {
  const { abortSignal, encryptionKeyRing, prisma, subscribe, subscribeControlTick, dispatchRuntime } = deps
  const state = readMetaAppConfig(process.env)
  if (state.status === 'partial') {
    console.warn(
      `[worker] Facebook and Instagram channels are off: ${state.missing.join(', ')} missing or invalid`,
    )
  }
  const jobDeps: CommsMetaJobDeps = {
    prisma,
    encryptionKeyRing,
    client: state.status === 'configured' ? bindServiceToWorkerClaims(createMetaGraphClient({ config: state.config }), {
      network: true, lifecycleMethods: ['buildAuthorizeUrl'],
    }) : null,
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

  const verifySweep: TeamSweep = { kind: 'comms_meta_verify_due', intervalMs: 15 * 60_000,
    enabled: Boolean(jobDeps.client), continueTarget: async (target) => {
      await sweepCommsMetaConnections(prisma, Math.floor(Date.now() / (15 * 60_000)), new Date(), target.id)
    } }
  subscribeControlTick(COMMS_META_VERIFY_SWEEP_TOPIC, () => runClaimedTeamSweep(dispatchRuntime, verifySweep),
    { signal: abortSignal })


  subscribe(
    COMMS_META_VERIFY_TOPIC,
    async (job) => {
      await verifyCommsMetaConnection(jobDeps, CommsMetaVerifyJobPayloadSchema.parse(job.payload))
    },
    { signal: abortSignal },
  )

  // A person resumed automatic replies on a conversation still owed an answer:
  // wake its channel's agent, in a transaction of its own.
  subscribe(
    COMMS_AGENT_WAKE_TOPIC,
    async (job) => {
      await wakeClientsConversation(prisma, CommsAgentWakeJobPayloadSchema.parse(job.payload))
    },
    { signal: abortSignal },
  )

  return { metaConfigured: jobDeps.client !== null,
    stop: startClaimedTeamSweeps(dispatchRuntime, [verifySweep], abortSignal) }
}
