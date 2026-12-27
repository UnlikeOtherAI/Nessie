import type { Prisma, PrismaClient, RunStatus, RunSteeringInputDropReason } from '@prisma/client'
import { dropWaitingSteeringInputs, RUN_PAUSED_EVENT, steeredMessageIdsOfRun } from '@nessie/db'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { releaseAgentTodosForTerminalRun } from '@nessie/team-admin'

import { releaseRunCloudBrowsers } from '../browser-cloud/release-hook.js'
import { clearCrashCheckpoint, clearCrashCheckpointForUnheldRun } from './crash-checkpoint.js'
import { clearRunToolEffects } from './tool-effect-ledger.js'
import { settleClientsServiceRunEnd } from './clients-service-setup.js'
import { syncTicketWorking } from './ticket-working-marker.js'
import { clearWorking, workingMessageIdForTrigger } from './working-marker.js'

type CleanupMode = 'best-effort' | 'required'

const runCleanup = async (
  mode: CleanupMode,
  label: string,
  runId: string,
  work: () => Promise<void>,
): Promise<void> => {
  try {
    await work()
  } catch (error) {
    if (mode === 'required') throw error
    console.warn(`[worker] could not ${label} for run`, runId, error)
  }
}

/** Shed resumable state only after a run has reached a settled status. */
export const cleanupRunResumeState = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  runId: string,
  input: { executorToken?: string | null; mode: CleanupMode },
): Promise<void> => {
  await runCleanup(input.mode, 'clear crash checkpoint', runId, async () => {
    await (input.executorToken
      ? clearCrashCheckpoint(prisma, runId, input.executorToken)
      : clearCrashCheckpointForUnheldRun(prisma, runId))
  })
  await runCleanup(input.mode, 'clear tool-effect claims', runId, async () => {
    await clearRunToolEffects(prisma, runId)
  })
}

/**
 * Why a thought steer the run never read was not read: the run was stopped,
 * paused (its handover wrote `run.paused`), parked for an approval or a
 * person's answer — a parked run is resumed by a new run, never in place — or
 * it simply finished.
 */
const unreadSteerReasonOf = async (
  prisma: PrismaClient,
  runId: string,
  status: RunStatus,
): Promise<RunSteeringInputDropReason> => {
  if (status === 'cancelled') return 'stopped'
  if (status === 'waiting_approval' || status === 'waiting_input') return 'suspended'
  const paused = await prisma.taskEvent.findFirst({
    where: { eventType: RUN_PAUSED_EVENT, task: { runId } },
    select: { id: true },
  })
  return paused ? 'paused' : 'finished'
}

/**
 * The run's execution is over: every thought steer still waiting for it is
 * marked dropped with why, and kept — its author's thought process shows it
 * with that reason and offers it to the chat. Never drained, never folded into
 * a continuation. A steer the run took at its last boundary keeps `taken_at`
 * (`dropWaitingSteeringInputs` is guarded). Called from every terminal
 * transition (`cleanupTerminalRun`) and from a suspension (`updateRunStatus`).
 */
export const dropUnreadThoughtSteers = async (
  prisma: PrismaClient,
  runId: string,
  input: { mode: CleanupMode; status: RunStatus },
): Promise<void> => {
  await runCleanup(input.mode, 'mark unread thought steers', runId, async () => {
    await dropWaitingSteeringInputs(prisma, { reason: await unreadSteerReasonOf(prisma, runId, input.status), runId })
  })
}

/**
 * Finish the cleanup obligations shared by every terminal run. Completion
 * follow-ups use required mode so a database fault redelivers the durable job;
 * legacy terminal paths retain their post-status best-effort behavior.
 */
export const cleanupTerminalRun = async (
  prisma: PrismaClient,
  runId: string,
  transport: PgRealtimeTransport | null,
  input: { executorToken?: string | null; mode: CleanupMode },
): Promise<void> => {
  await cleanupRunResumeState(prisma, runId, input)
  await runCleanup(input.mode, 'finish terminal cleanup', runId, async () => {
    const run = await prisma.run.findUnique({
      select: {
        agentId: true, principalUserId: true, status: true, threadId: true, triggerMessageId: true, ticketWorkId: true,
        triggerMessage: { select: { role: true, metadata: true } },
      },
      where: { id: runId },
    })
    if (run?.ticketWorkId) await syncTicketWorking(prisma, transport, run.ticketWorkId)
    if (run) await dropUnreadThoughtSteers(prisma, runId, { mode: input.mode, status: run.status })
    await releaseAgentTodosForTerminalRun(prisma, runId)
    await releaseRunCloudBrowsers(runId)
    // A customer service's run that ended without reporting settles its request.
    await settleClientsServiceRunEnd(prisma, runId)
    if (!run?.triggerMessageId) return
    const clear = (messageId: string): Promise<void> => clearWorking(prisma, transport, {
      agentId: run.agentId,
      messageId,
      ...(run.principalUserId ? { onBehalfOfUserId: run.principalUserId } : {}),
      threadId: run.threadId,
    })
    await clear(workingMessageIdForTrigger({ ...run.triggerMessage, id: run.triggerMessageId }))
    // And the marker on every message the run took while it worked
    // (`run-steering.ts`); only a run with a trigger takes any.
    for (const messageId of await steeredMessageIdsOfRun(prisma, runId)) await clear(messageId)
  })
}
