import {
  OrchestrateDecideJobPayloadSchema,
  RUN_AUTO_CONTINUATION_TOPIC,
  RUN_COMPLETION_FOLLOWUP_TOPIC,
  RunAutoContinuationJobPayloadSchema,
  RunCompletionFollowupJobPayloadSchema,
  RunExecuteJobPayloadSchema,
} from '@nessie/schemas'
import { createLedgerDecisionClient, isLedgerEndpoint, recordInferenceUsage } from '@nessie/runtime'
import { MEMORY_CONSOLIDATION_TOPIC } from './run/memory-consolidation.js'
import { executeRunJob } from './run/execute.js'
import { executeRunCompletionFollowup } from './run/execute/completion-followup.js'
import { startAutoContinuation } from './run/execute/continuation.js'
import { executeRunMemoryConsolidationJob } from './run/memory-consolidation.js'
import { executeOrchestrateDecideJob } from './run/orchestrate.js'
import { executeExecutorCommandJob, subscribeExecutorCommandLanes } from './control/executor-commands.js'
import { bindServiceToWorkerClaims } from './authority/claim-services.js'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'
import { LEARNING_REVIEW_TOPIC } from '@nessie/memory'
import { executeLearningReview } from './run/learning-review.js'

export const registerRunSubscriptions = (deps: WorkerCoreSubscriptionDeps): void => {
  const {
    abortSignal, cloudBrowser, config, deepCrm, deepSignalMcpIdentity, encryptionKeyRing, ledgerIdentity, mcpSecrets,
    modelClient, pool, prisma, queueProvider, realtimeTransport, subscribe, subscriptionSecrets,
  } = deps
  const decisionClient = config.model.baseUrl && config.model.apiKey && isLedgerEndpoint(config.model.baseUrl)
    ? bindServiceToWorkerClaims(createLedgerDecisionClient({
        baseUrl: config.model.baseUrl,
        apiKey: config.model.apiKey,
        requestHeaders: ledgerIdentity
          ? (attribution) => ledgerIdentity.requestHeaders(attribution, { requireUoaIdentity: true })
          : undefined,
        recordUsage: (invocations, attribution) => recordInferenceUsage(prisma, { attribution, invocations }),
      }), { network: true })
    : undefined
subscribe(
  'run.execute',
  // The per-job signal, not the subscription's: it fires on a drain, on a
  // lost lock, and on an abandon, and it is what lets a 45-minute agentic run
  // reach its crash checkpoint and hand the run back inside the shutdown
  // grace instead of being killed mid-inference.
  async (job, { signal }) => {
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    await executeRunJob(
      {
        cloudBrowser,
        decisionClient,
        deepCrm,
        deepSignalMcpIdentity,
        atRestEncryptionKeyRing: encryptionKeyRing,
        executorCommandEncryptionSecret: encryptionKeyRing,
        ledgerIdentity,
        mcpSecrets,
        modelClient,
        prisma,
        queueProvider,
        realtimeTransport,
        searchConfig: {
          modelClient,
          pool,
        },
        subscriptionSecrets,
      },
      payload,
      { attempt: job.attempt, maxAttempts: job.maxAttempts },
      { signal },
    )
  },
  {
    signal: abortSignal,
  },
)
subscribe(
  RUN_COMPLETION_FOLLOWUP_TOPIC,
  async (job) => {
    const payload = RunCompletionFollowupJobPayloadSchema.parse(job.payload)
    await executeRunCompletionFollowup(
      {
        cloudBrowser,
        decisionClient,
        deepCrm,
        deepSignalMcpIdentity,
        atRestEncryptionKeyRing: encryptionKeyRing,
        executorCommandEncryptionSecret: encryptionKeyRing,
        ledgerIdentity,
        mcpSecrets,
        modelClient,
        prisma,
        queueProvider,
        realtimeTransport,
        searchConfig: { modelClient, pool },
        subscriptionSecrets,
      },
      payload,
    )
  },
  { signal: abortSignal },
)
// A stopped run's auto-continuation that found its thread busy, trying again.
subscribe(
  RUN_AUTO_CONTINUATION_TOPIC,
  async (job) => {
    await startAutoContinuation(prisma, RunAutoContinuationJobPayloadSchema.parse(job.payload))
  },
  { signal: abortSignal },
)
subscribeExecutorCommandLanes(
  subscribe,
  async (job) => {
    await executeExecutorCommandJob(prisma, encryptionKeyRing, job.payload)
  },
  { signal: abortSignal },
)
subscribe(
  'orchestrate.decide',
  async (job) => {
    const payload = OrchestrateDecideJobPayloadSchema.parse(job.payload)
    await executeOrchestrateDecideJob(
      { modelClient, decisionClient, prisma, realtimeTransport },
      payload,
    )
  },
  { signal: abortSignal },
)
subscribe(
  MEMORY_CONSOLIDATION_TOPIC,
  async (job) => {
    await executeRunMemoryConsolidationJob(
      {
        captureConfig: {
          modelClient,
          pool,
          ...(decisionClient ? { decisionClient } : {}),
        },
        ledgerIdentity,
        prisma,
        requireCapturedIdentity: ledgerIdentity !== null && isLedgerEndpoint(config.model.baseUrl),
        attempt: job.attempt,
      },
      job.payload,
    )
  },
  { signal: abortSignal },
)

  subscribe(LEARNING_REVIEW_TOPIC, async (job) => {
    await executeLearningReview({ prisma, ledgerIdentity, decisionClient }, job.payload, job.attempt)
  }, { signal: abortSignal })
}
