import { DASHBOARD_REFRESH_TOPIC } from '@nessie/dashboard'
import { resolveAdmittedSweepTargetKey } from '@nessie/runtime'

import { enqueueBoardSourceSync, enqueueQueueJob } from '../queue.js'
import { sweepDueAgentReminders } from '../control/agent-reminder-fire.js'
import { sweepDueBoardSources } from '../control/board-source-sync.js'
import { sweepDueDashboardSources } from '../control/dashboard-refresh.js'
import { sweepDueGmailSends } from '../control/gmail-send-sweep.js'
import { sweepStaleMailboxSendActions } from '../control/mailbox-send-sweep.js'
import { dispatchNextMailboxMessage } from '../control/mailbox.js'
import { retryFailedTriggerDeliveries, reattemptTriggerDelivery, sweepDueScheduledTriggers } from '../control/triggers.js'
import { sweepAgentDelegations } from '../run/delegation/reconcile.js'
import { sweepPendingThreadMessages } from '../run/thread-serialization.js'
import { sweepTaskSets } from '../task-sets/state.js'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'
import type { TeamSweep } from './runtime.js'

/** Configured work stays with the receipt's original human and source fence. */
export const configuredWorkerSweeps = (deps: WorkerSweepDeps): readonly TeamSweep[] => {
  const { prisma, realtimeTransport, encryptionKeyRing } = deps
  return [
    { kind: 'task_set_due', intervalMs: 15_000,
      continueTarget: (target) => sweepTaskSets(prisma, new Date(), target.id) },
    { kind: 'scheduled_trigger_due', intervalMs: 15_000,
      continueTarget: async (target) => {
        await sweepDueScheduledTriggers(prisma, { limit: 1, triggerId: target.id })
      } },
    { kind: 'agent_reminder_due', intervalMs: 15_000,
      continueTarget: async (target) => { await sweepDueAgentReminders(prisma, { limit: 1, reminderId: target.id }) } },
    { kind: 'gmail_send_due', intervalMs: 5_000,
      continueTarget: async (target) => {
        if (target.sourceVariant === 'mailbox_send_action') {
          await sweepStaleMailboxSendActions(prisma, { actionId: target.id })
        } else {
          await sweepDueGmailSends(prisma, { encryptionSecret: encryptionKeyRing, actionId: target.id })
        }
      } },
    { kind: 'dashboard_source_due', intervalMs: 30_000,
      continueTarget: async (target) => {
        for (const source of await sweepDueDashboardSources(prisma, { limit: 1, sourceId: target.id })) {
          await enqueueQueueJob(prisma, { topic: DASHBOARD_REFRESH_TOPIC, payload: { sourceId: source.sourceId },
            idempotencyKey: `dashboard:refresh:${source.sourceId}` })
        }
      } },
    { kind: 'board_source_due', intervalMs: 30_000,
      continueTarget: async (target) => {
        for (const source of await sweepDueBoardSources(prisma, { limit: 1, sourceId: target.id })) {
          await enqueueBoardSourceSync(prisma, 'incremental', source.sourceId, source.claimedAt)
        }
      } },
    { kind: 'failed_trigger_delivery', intervalMs: 15_000,
      continueTarget: async (target) => {
        await retryFailedTriggerDeliveries(prisma, reattemptTriggerDelivery, { limit: 1, deliveryId: target.id })
      } },
    { kind: 'agent_delegation_reconcile', intervalMs: 5_000,
      continueTarget: async (target) => { await sweepAgentDelegations(prisma, 1, target.id) } },
    { kind: 'mailbox_dispatch', intervalMs: 5_000,
      continueTarget: async (target) => { await dispatchNextMailboxMessage(prisma, realtimeTransport, target.id) } },
    { kind: 'pending_thread_batch', intervalMs: 10_000,
      continueTarget: async (target) => {
        const key = await resolveAdmittedSweepTargetKey('pending_thread_batch', target.receiptId)
        await sweepPendingThreadMessages(prisma, { limit: 1, pendingSeq: BigInt(key) })
      } },
  ]
}
