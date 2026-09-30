import { createWorkerMechanicalServices, expireDeadQueueJobs } from '@nessie/runtime'
import { createSubscriptionVaultEraser } from '@nessie/model-subscriptions'
import { PUSH_SEND_CLAIM_SWEEP_INTERVAL_MS, sweepExpiredPushSendClaims } from '../control/push-claim-sweep.js'
import {
  expireStaleControlClaims, reapExpiredCloudBrowserSessions, reconcileTombstonedAgentBrowsers,
} from '@nessie/browser-cloud'
import {
  expireExecutorConversationLeases, publishExecutorLeaseChanges, publishExpiredExecutorStatuses,
} from '@nessie/executor-manage'

import { reapAbandonedDocumentSessions } from '../control/document-session-reaper.js'
import { sweepExpiredActiveCalls } from '../control/call-lifecycle.js'
import { sweepSettledBudgetReservations } from '../control/budget-reservation-sweep.js'
import { expireExecutionLeases, renewExecutionLeases } from '../control/execution/leases.js'
import { reclaimExpiredMailboxMessages } from '../control/mailbox.js'
import { reapDeletedMessageEmbeddings, sweepMessageEmbeddings } from '../control/message-embedding-sweep.js'
import { reapDeletedTaskEmbeddings, sweepTaskEmbeddings } from '../control/task-embedding-sweep.js'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'
import type { TeamSweep } from './runtime.js'

/** Each continuation can inspect only its leased root and the compiled parent graph. */
export const mechanicalWorkerSweeps = (deps: WorkerSweepDeps): readonly TeamSweep[] => {
  const { prisma, realtimeTransport, cloudBrowser, modelClient } = deps
  const mechanical = createWorkerMechanicalServices(deps.dispatchRuntime)
  const eraseSubscriptionVault = createSubscriptionVaultEraser(deps.dispatchRuntime, deps.subscriptionSecrets)
  return [
    { kind: 'realtime_replay_prune', intervalMs: 60_000,
      continueTarget: async () => { await mechanical.deleteClaimedExpiredEvent() } },
    { kind: 'model_subscription_vault_erasure', intervalMs: 60_000,
      continueTarget: eraseSubscriptionVault },
    { kind: 'executor_status_expiry', intervalMs: 10_000,
      continueTarget: async (target) => {
        await publishExpiredExecutorStatuses(prisma, realtimeTransport, new Date(), target.id)
      } },
    { kind: 'active_call_expiry', intervalMs: 60_000,
      continueTarget: async (target) => {
        await sweepExpiredActiveCalls(prisma, realtimeTransport, new Date(Date.now() - 8 * 60 * 60_000), target.id)
      } },
    { kind: 'workflow_step_reap', intervalMs: 15_000,
      continueTarget: async () => { await mechanical.reduceWorkflowStepExpiry() } },
    { kind: 'budget_reservation_settle', intervalMs: 60_000,
      continueTarget: async (target) => { await sweepSettledBudgetReservations(prisma, target.id) } },
    { kind: 'document_session_reap', intervalMs: 60_000,
      continueTarget: async (target) => {
        await reapAbandonedDocumentSessions(prisma, {
          sessionId: target.id,
          publishSse: (threadId, event, data) => realtimeTransport.publishSse(threadId, event, data),
        })
      } },
    { kind: 'cloud_browser_expiry', intervalMs: 30_000,
      continueTarget: async (target) => {
        await reapExpiredCloudBrowserSessions(cloudBrowser, target.sourceVariant === 'browser_personal_grant'
          ? { limit: 1, personalGrantId: target.id } : { limit: 1, sessionId: target.id })
      } },
    { kind: 'browser_control_expiry', intervalMs: 30_000,
      continueTarget: async (target) => { await expireStaleControlClaims(prisma, new Date(), target.id) } },
    { kind: 'deleted_agent_browser_reconcile', intervalMs: 30_000,
      continueTarget: async (target) => {
        await reconcileTombstonedAgentBrowsers(cloudBrowser, { limit: 1, agentBrowserId: target.id })
      } },
    { kind: 'mailbox_lease_reclaim', intervalMs: 5_000,
      continueTarget: async (target) => { await reclaimExpiredMailboxMessages(prisma, target.id) } },
    { kind: 'stale_comms_reply', intervalMs: 60_000,
      continueTarget: async () => { await mechanical.reduceCommsReplyExpiry() } },
    { kind: 'execution_lease_renew', intervalMs: 30_000,
      continueTarget: async (target) => { await renewExecutionLeases(prisma, { leaseId: target.id }) } },
    { kind: 'push_claim_expiry', intervalMs: PUSH_SEND_CLAIM_SWEEP_INTERVAL_MS,
      continueTarget: async (target) => { await sweepExpiredPushSendClaims(prisma, target.id) } },
    { kind: 'dead_queue_job_expire', intervalMs: 15_000,
      continueTarget: async (target) => { await expireDeadQueueJobs(deps.pool, target.id) } },
    { kind: 'execution_lease_expire', intervalMs: 15_000,
      continueTarget: async (target) => { await expireExecutionLeases(prisma, target.id) } },
    { kind: 'deleted_message_embedding', intervalMs: 60_000,
      continueTarget: async (target) => { await reapDeletedMessageEmbeddings(prisma, 1, target.id) } },
    { kind: 'deleted_task_embedding', intervalMs: 60_000,
      continueTarget: async (target) => { await reapDeletedTaskEmbeddings(prisma, 1, target.id) } },
    { kind: 'pending_message_embedding', intervalMs: 60_000,
      continueTarget: async (target) => {
        await sweepMessageEmbeddings(prisma, { embeddingModel: modelClient.embeddingModel, messageId: target.id })
      } },
    { kind: 'pending_task_embedding', intervalMs: 60_000,
      continueTarget: async (target) => {
        await sweepTaskEmbeddings(prisma, { embeddingModel: modelClient.embeddingModel, taskId: target.id })
      } },
    { kind: 'executor_conversation_lease', intervalMs: 5 * 60_000,
      continueTarget: async (target) => {
        const ended = await expireExecutorConversationLeases(prisma, new Date(), 1, target.id)
        await publishExecutorLeaseChanges(realtimeTransport, ended)
      } },
  ]
}
