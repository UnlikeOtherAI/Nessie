import type { DeepWaterHandoffRunLocator } from '@nessie/runtime'
import {
  PersonalInferenceRunSnapshotSchema,
  parseAgentId,
  parseRunId,
  parseThreadId,
  type RunExecuteJobPayload,
  type RunStatus,
} from '@nessie/schemas'
import { initializeRunTechnicalRoot } from './root-technical-admission.js'
import { syncTicketWorking } from './ticket-working-marker.js'
import { markWorking, workingMessageIdForTrigger } from './working-marker.js'
import { claimRunJobExecution } from './ticket-question-claim.js'
import { RunFundingChanged } from './subscription-binding.js'
import { startExecutorHeartbeat } from './lifecycle.js'
import { cancelRunAtClaim } from './cancel-stop.js'
import { steeringRequesterOf } from './run-steering.js'
import type { RunJobTriggerMessage } from './run-job-admission.js'
import type { RunJobState } from './run-job-dispositions.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** The claim this execution holds on its run. */
export type HeldRunClaim = {
  /** `running` means a takeover from a silent executor: resume, never restart. */
  priorStatus: RunStatus
  retrySetup?: true
  /** Who the run takes steers from mid-run, as the claim stored it. */
  steeringRequesterUserId: string | null
  token: string
}

/**
 * Claim the run for this execution and announce that it started: technical
 * root admission, the heartbeat, the working marker and `stream.start`.
 *
 * `null` means this execution does not hold the run and the job is finished:
 * the run is terminal or a live executor holds it, and re-delivering the job
 * would only race that executor; or its Stop was requested, and it was ended
 * here without executing (`cancelRunAtClaim`). Each step advances `state` as it lands, so
 * the job's dispositions stop exactly what was started even when a later step
 * throws.
 */
export const claimAndStartRunJob = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  state: RunJobState,
  input: { handoffLocator: DeepWaterHandoffRunLocator | null; message: RunJobTriggerMessage
    onBusyTicket?: (() => void) | undefined
    subscriptionBinding?: import('./subscription-binding.js').RunSubscriptionBinding | null },
): Promise<HeldRunClaim | null> => {
  // Decided once, over the revalidated payload, and stored by the claim: the
  // loop's steering, `stream.start` and every reader share this one answer.
  const steeringRequesterUserId = steeringRequesterOf(payload, context, input.handoffLocator !== null)
  const personalInferenceSnapshot = context.run.personalInferenceSnapshot
    ? PersonalInferenceRunSnapshotSchema.parse(context.run.personalInferenceSnapshot) : null
  const { claim, kickoff } = await claimRunJobExecution(deps, context, payload.messageId, {
    steeringRequesterUserId, personalInferenceSnapshot,
  }, input.subscriptionBinding)
  if (!claim) return null
  if (kickoff) Object.assign(input.message, kickoff)
  if (!claim.claimed && claim.reason === 'cancel_requested') {
    // Stop was requested before this execution could start: end the run,
    // never execute it. It never started, so it records no stage timing.
    await cancelRunAtClaim(deps, payload, context)
    return null
  }
  if (!claim.claimed && claim.priorStatus === 'pending') {
    // The row is still pending, but it gained a personal source while
    // we were resolving funding. Its publisher may never reach the claim.
    throw new RunFundingChanged('The pending run acquired a different model source.')
  }
  if (!claim.claimed) {
    // Only the winner can decide whether a DeepWater handoff needs recovery.
    // Keep a ticket retry available if the predecessor still owns the run
    // but its job has already been returned to the queue during a drain.
    if (context.run.ticketWorkId && claim.priorStatus === 'running') input.onBusyTicket?.()
    console.log(
      `[worker] run ${context.run.id} is terminal or held by a live executor; skipping`,
    )
    return null
  }
  state.beforeFirstDispatch = claim.priorStatus === 'pending' || claim.retrySetup === true
  await initializeRunTechnicalRoot(deps, context, claim.priorStatus, claim.token)
  state.claimedAt = new Date()
  state.resumed = claim.priorStatus === 'running'
  // Keeps this executor's claim fresh for as long as it is really working, so
  // no other worker mistakes a slow run for a crashed one. Stopped on every
  // exit path by the job's dispositions.
  state.heartbeat = startExecutorHeartbeat(deps.prisma, context.run.id)
  // Show on the message itself that this run picked it up. Cleared by the
  // terminal status transition in `lifecycle.ts`, so no path here has to
  // remember to take it back off.
  await markWorking(deps.prisma, deps.realtimeTransport, {
    agentId: context.agent.id,
    messageId: workingMessageIdForTrigger({ ...input.message, id: payload.messageId }),
    ...(context.run.principalUserId
      ? { onBehalfOfUserId: context.run.principalUserId }
      : {}),
    threadId: context.run.threadId,
  })
  const workId = payload.actorContext.actionContext.ticketWorkId
  if (workId) await syncTicketWorking(deps.prisma, deps.realtimeTransport, workId)
  // The transport may deliver the start and then lose its acknowledgement.
  state.streamStarted = true
  await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.start', {
    agentId: parseAgentId(context.agent.id),
    // Where this run's reply will land, so viewers can anchor the live
    // thinking surface to the right surface from the first token.
    rootMessageId: context.replyRootMessageId ?? null,
    runId: parseRunId(context.run.id),
    steeringRequesterUserId,
    threadId: parseThreadId(context.run.threadId),
  })
  return { priorStatus: claim.priorStatus, steeringRequesterUserId, token: claim.token,
    ...(claim.retrySetup ? { retrySetup: true } : {}) }
}
