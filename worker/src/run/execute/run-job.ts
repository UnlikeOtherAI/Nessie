import { admitRunFunding } from './run-funding-admission.js'
import { executeClaimedRun } from './claimed-run-execution.js'
import { admitReplyCheckpoint } from './reply-checkpoint-admission.js'
import { initializeRunTechnicalRoot } from './root-technical-admission.js'
import { completeModelReplacementProbe } from './model-replacement-probe.js'
import {
  markDeepWaterHandoffRecoveryNeeded,
  QueueRetryAfterError,
  type DeepWaterHandoffRunLocator,
} from '@nessie/runtime'
import {
  parseAgentId,
  parseRunId,
  parseThreadId,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import {
  createDeepWaterHandoffGuard,
  type DeepWaterHandoffGuard,
  DeepWaterHandoffInvariantError,
} from '../deepwater-handoff-guard.js'
import { resolveDeepWaterHandoffMarker } from '../deepwater-handoff-metadata.js'
import { ensureRunPlanContext, markRunPlanStarted } from '../plans.js'
import { shouldRetryRunWithoutTerminalizing, type QueueAttempt } from '../tool-execution-errors.js'
import type { LoopResult } from '../agentic-loop.js'
import { RunDrainedError } from '../loop-resume.js'
import { createRunStageClock, readRunTerminalOutcome, recordRunTimingEvents } from './run-timing.js'
import { markWorking, workingMessageIdForTrigger } from './working-marker.js'
import { runExternalConversation } from '../external-conversation.js'
import {
  claimRunForExecution,
  loadRunContext,
  handBackRunExecutionForRetry,
  RunFencedError,
  setAgentStatus,
  startExecutorHeartbeat,
  updateTaskStatus,
  updateRunStatus,
  withRunExecutorFence,
} from './lifecycle.js'
import { validateRunActorContext } from './policy.js'
import { publishAgentStatus, publishRunUpdated, publishTaskUpdated } from './realtime.js'
import {
  persistResolvedReplyAnchor,
  resolveConversationRootMessageId,
  resolveReplyRootMessageId,
} from './reply-placement.js'
import { earlierThreadRoot, readOneOnOnePlan } from './one-on-one-plan.js'
import { buildScopes } from './scopes.js'
import { createRunRecorders } from './run-recorders.js'
import { steeringRequesterOf } from './run-steering.js'
import { handleRunFailurePath } from './run-failure-path.js'
import type { ExecutionDependencies, RunContext, RunPlanContext } from './types.js'
import { assertGlobalAgentRunPlacement } from './global-agent-placement.js'
import { assertPrivateAgentExecutionPlacement } from './private-agent-placement.js'
import { resolveRunKickoffPrompt } from './run-kickoff-prompt.js'
import { loadCrashCheckpoint } from './crash-checkpoint.js'
import { admitTriggerMessageLineage } from './private-conversation-lineage.js'
import { revalidateChannelPolicyRun } from './channel-policy-admission.js'
import { persistCurrentRunBasis } from './agent-message.js'
import {
  assertPersonalAssistantPresenceRunPlacement,
  PersonalAssistantPresencePlacementError,
} from './personal-assistant-presence-placement.js'
import { revalidateQueuedRunAdmission } from './queued-run-admission.js'
import { admitDelegationRun, failDelegationSetup } from '../delegation/admission.js'

const cancelRunBeforeExecution = async (
  deps: ExecutionDependencies,
  context: RunContext,
): Promise<void> => {
  await updateRunStatus(deps.prisma, context.run.id, 'cancelled', deps.realtimeTransport)
  await updateTaskStatus(deps.prisma, context.task.id, 'cancelled')
  await publishRunUpdated(deps.realtimeTransport, context, 'cancelled')
  await publishTaskUpdated(
    deps.realtimeTransport,
    buildScopes(context),
    context.task.id,
    'cancelled',
  )
}

/**
 * The whole job runs as the execution that may come to hold this run: the claim
 * stamps its fencing token into the surrounding context, and every status write
 * underneath — here, in the terminal paths, in an external-conversation turn —
 * carries it without being handed it. The scope dies with the job, so nothing
 * has to be released on any exit path.
 */
export const executeRunJob = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  queueAttempt: QueueAttempt,
  // The queue's per-job abort signal (`handler(job, { signal })`), which fires
  // when this worker is draining or the job's lock is lost. Threaded all the
  // way into the agentic loop so a drain reaches the checkpoint path instead of
  // killing a 45-minute run mid-inference.
  options: { signal?: AbortSignal } = {},
): Promise<void> =>
  withRunExecutorFence(
    payload.runId,
    () => runJobUnderFence(deps, payload, queueAttempt, options),
  )

const runJobUnderFence = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  queueAttempt: QueueAttempt,
  options: { signal?: AbortSignal },
): Promise<void> => {
  // Terminal runs need no work. A running run must still reach the fenced
  // claim below: only a stale executor heartbeat permits crash recovery.
  const existingRun = await deps.prisma.run.findUnique({
    where: { id: payload.runId },
    select: { status: true, finishedAt: true, delegationRootRunId: true, continuationOfRunId: true },
  })
  if (
    existingRun
    && (existingRun.status === 'completed'
      || existingRun.status === 'failed'
      || existingRun.status === 'cancelled')
  ) {
    console.log(`[worker] Skipping already-${existingRun.status} run ${payload.runId}`)
    return
  }
  if ((existingRun?.delegationRootRunId || existingRun?.continuationOfRunId)
    && !await admitDelegationRun(deps.prisma, payload.runId, payload)) return
  const context = await loadRunContext(deps.prisma, payload).catch(async (error: unknown) => {
    if (existingRun?.delegationRootRunId && queueAttempt.attempt >= queueAttempt.maxAttempts) {
      await failDelegationSetup(deps.prisma, payload.runId)
    }
    throw error
  })
  if (!context) {
    return
  }
  // Run admission for a soft-deleted agent. `DELETE /api/agents/:agentId`
  // cancels everything queued and asks every running loop to stop, but a job
  // already in flight in the queue can still arrive here afterwards — and the
  // agent row deliberately still exists, so nothing else refuses it.
  //
  // Quiet cancellation, like the presence guard below and for the same reason:
  // posting a failure notice would be the deleted agent speaking.
  if (context.agent.deletedAt) {
    await cancelRunBeforeExecution(deps, context)
    return
  }
  // A queued PA presence run must not act after its owner leaves the room or
  // is deactivated. This is deliberately a quiet cancellation, not the normal
  // failure path: posting a failure would itself be an unauthorized PA action.
  try {
    await assertPersonalAssistantPresenceRunPlacement(deps.prisma, context)
  } catch (error) {
    if (!(error instanceof PersonalAssistantPresencePlacementError)) throw error
    await cancelRunBeforeExecution(deps, context)
    return
  }

  if (await revalidateQueuedRunAdmission(deps.prisma, context, payload) === 'cancelled') {
    await cancelRunBeforeExecution(deps, context)
    return
  }

  const message = await deps.prisma.message.findUnique({
    where: { id: payload.messageId },
    select: {
      agentId: true,
      channelDecision: true,
      basisScopes: { select: { scopeType: true, scopeId: true } },
      content: true,
      // The origin every `run.stages` offset is measured from.
      createdAt: true,
      disclosureSources: {
        select: { sourceAuthorUserId: true, sourceChannelId: true },
      },
      metadata: true,
      onBehalfOfUserId: true,
      role: true,
      rootMessageId: true,
      thread: { select: { channel: { select: { id: true, visibility: true } } } },
      userId: true,
    },
  })
  if (!message) {
    return
  }

  let prompt = payload.promptOverride ?? message.content
  const handoffMarker = resolveDeepWaterHandoffMarker(message.metadata)
  let streamStarted = false
  let planContext: RunPlanContext | null = null
  let deepWaterHandoffGuard: DeepWaterHandoffGuard | null = null
  // Per-run stage-timing capture (see run-timing.ts). `claimedAt` is the
  // claim→terminal baseline and gates emission: it stays null on any path that
  // returns before claiming (budget-gate block, lost claim), so those non-runs
  // emit nothing. `terminalOutcome` is set only where the run actually reaches a
  // terminal state, so a retry-throw (run left `running`) also emits nothing.
  let claimedAt: Date | null = null
  // Started by the claim, stopped in the `finally`. Null on every path that
  // returns before claiming, which is exactly the set of paths with no claim to
  // keep alive.
  let heartbeat: { stop: () => void } | null = null
  const loop: { result: LoopResult | null } = { result: null }
  let terminalOutcome: 'completed' | 'failed' | 'cancelled' | null = null
  // Caller-owned invocation accumulator. The agent loop pushes every inference
  // invocation here live, so a run that throws mid-loop (crash/abort) still
  // carries its partial token spend — the failure path persists it so failed
  // spend stays attributable in the local ledger (buzz #1659). The stage clock
  // owns it so `run.stages` knows when each call returned (see run-timing.ts).
  const stageClock = createRunStageClock()
  const { invocations } = stageClock
  const handoffTeamId =
    payload.actorContext.tenant.teamId ?? payload.actorContext.actionContext.teamId ?? null
  let handoffLocator: DeepWaterHandoffRunLocator | null = null
  if (handoffMarker.kind === 'found' && handoffTeamId) {
    handoffLocator = {
      messageId: payload.messageId,
      organizationId: context.channel.organizationId,
      runId: handoffMarker.runId,
      teamId: handoffTeamId,
      threadId: context.run.threadId,
    }
  }

  context.oneOnOnePlan = readOneOnOnePlan(message.channelDecision, {
    agentId: context.agent.id, principalUserId: context.run.principalUserId,
  })
  context.replyRootMessageId = resolveReplyRootMessageId(
    { id: payload.messageId, rootMessageId: message.rootMessageId },
    handoffLocator,
    context.run.replyPlacement,
    earlierThreadRoot(context.oneOnOnePlan),
  )
  context.conversationRootMessageId = resolveConversationRootMessageId({
    rootMessageId: message.rootMessageId,
  })
  await persistResolvedReplyAnchor(deps.prisma, context.run.id, context.replyRootMessageId)

  // Both live recorders, created before the `try` and closed in its `finally`:
  // they must exist before the first provider chunk, and every exit path —
  // completion, classified stop, crash, drain — has to settle them.
  const { documentStream, executionDeps, thinkingRecorder } = createRunRecorders(
    deps,
    context,
    payload.actorContext,
  )

  try {
    // Trigger and classifier input may be outside the recent transcript. Admit
    // both before checking the policy author's current right to read the prompt.
    // Malformed saved lineage goes through the terminal failure path as well.
    await admitTriggerMessageLineage(deps.prisma, context.consumedSources, message)
    payload = await revalidateChannelPolicyRun(deps.prisma, payload, context)
    await assertPrivateAgentExecutionPlacement(deps.prisma, context, payload)
    assertGlobalAgentRunPlacement(context)
    // External-agent turns bypass the inference loop entirely: the driver
    // proxies the message to the external product. Placement is still checked
    // first so a malformed private binding cannot reach any provider.
    if (
      context.agent.executionMode === 'external_mcp'
      && handoffMarker.kind === 'none'
    ) {
      await runExternalConversation(deps, payload, context, prompt)
      return
    }
    if (
      handoffMarker.kind === 'invalid'
      || (handoffMarker.kind === 'found' && !handoffLocator)
    ) {
      throw new DeepWaterHandoffInvariantError(
        handoffMarker.kind === 'found' ? handoffMarker.runId : null,
      )
    }
    deepWaterHandoffGuard = await createDeepWaterHandoffGuard({
      locator: handoffLocator,
      prisma: deps.prisma,
    })
    if (context.agent.executionMode === 'external_mcp') {
      throw new DeepWaterHandoffInvariantError(handoffLocator?.runId ?? null)
    }
    await validateRunActorContext(deps.prisma, payload.actorContext, context)

    if (!handoffLocator) await admitReplyCheckpoint(deps, payload, context)
    const funding = await admitRunFunding(deps, payload, context, handoffLocator)
    if (!funding) return
    const { subscriptionBinding } = funding
    // Decided once, over the revalidated payload, and stored by the claim: the
    // loop's steering, `stream.start` and every reader share this one answer.
    const steeringRequesterUserId = steeringRequesterOf(payload, context, handoffLocator !== null)
    const claim = await claimRunForExecution(deps.prisma, context.run.id, { steeringRequesterUserId })
    if (!claim.claimed) {
      if (handoffLocator) {
        await markDeepWaterHandoffRecoveryNeeded(deps.prisma, {
          ...handoffLocator,
          runId: handoffLocator.runId,
        })
      }
      // Ack, never nack: the run is terminal, or a live executor holds it and
      // is doing the work. Re-delivering the job would only race that executor.
      console.log(
        `[worker] run ${context.run.id} is terminal or held by a live executor; skipping`,
      )
      return
    }
    await initializeRunTechnicalRoot(deps, payload, context, claim.priorStatus)
    claimedAt = new Date()
    // Keeps this executor's claim fresh for as long as it is really working, so
    // no other worker mistakes a slow run for a crashed one. Stopped in the
    // `finally` on every exit path.
    heartbeat = startExecutorHeartbeat(deps.prisma, context.run.id)
    // Show on the message itself that this run picked it up. Cleared by the
    // terminal status transition in `lifecycle.ts`, so no path here has to
    // remember to take it back off.
    await markWorking(deps.prisma, deps.realtimeTransport, {
      agentId: context.agent.id,
      messageId: workingMessageIdForTrigger({ ...message, id: payload.messageId }),
      ...(context.run.principalUserId
        ? { onBehalfOfUserId: context.run.principalUserId }
        : {}),
      threadId: context.run.threadId,
    })
    await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.start', {
      agentId: parseAgentId(context.agent.id),
      // Where this run's reply will land, so viewers can anchor the live
      // thinking surface to the right surface from the first token.
      rootMessageId: context.replyRootMessageId ?? null,
      runId: parseRunId(context.run.id),
      steeringRequesterUserId,
      threadId: parseThreadId(context.run.threadId),
    })
    streamStarted = true

    if (await completeModelReplacementProbe(executionDeps, payload, context, {
      metadata: message.metadata, subscription: subscriptionBinding, thinkingRecorder, invocations,
      ...(options.signal ? { signal: options.signal } : {}),
      onPlan: (plan) => { planContext = plan },
    })) {
      terminalOutcome = 'completed'
      return
    }

    prompt = await resolveRunKickoffPrompt(deps.prisma, context, {
      actorContext: payload.actorContext,
      messageId: payload.messageId,
      metadata: message.metadata,
      prompt,
    })
    // Only a reclaimed running turn restores its own crash snapshot or working view.
    const resumeState = claim.priorStatus === 'running'
      ? await loadCrashCheckpoint(deps.prisma, context.run.id)
      : null
    if (resumeState) stageClock.carryOver(resumeState.invocations)
    if (claim.priorStatus === 'running') {
      console.log(
        resumeState
          ? `[worker] resuming run ${context.run.id} from its crash checkpoint `
            + `(iteration ${resumeState.iterations}, `
            + `${Object.keys(resumeState.toolResults).length} tool result(s) recorded)`
          : `[worker] re-claimed run ${context.run.id} has no crash checkpoint; `
            + 'recovering its durable working view if admitted',
      )
    }
    // Plans persist the prompt in both their goal and root-step payload. Stamp
    // its source basis first: a reader must never observe the plan in the gap
    // before this run produces its first reply.
    await persistCurrentRunBasis(deps.prisma, context)
    planContext = await ensureRunPlanContext(deps.prisma, {
      agentId: context.agent.id,
      channelId: context.channel.id,
      createdByActorId: payload.actorContext.actor.actorId,
      createdByActorType: payload.actorContext.actor.actorType,
      goal: prompt,
      organizationId: context.channel.organizationId,
      runId: context.run.id,
    })
    await updateTaskStatus(deps.prisma, context.task.id, 'in_progress')
    await markRunPlanStarted(deps.prisma, planContext)
    await setAgentStatus(deps.prisma, context.agent.id, 'thinking')
    await publishRunUpdated(deps.realtimeTransport, context, 'running')
    await publishTaskUpdated(
      deps.realtimeTransport,
      buildScopes(context),
      context.task.id,
      'in_progress',
    )
    await publishAgentStatus(deps.realtimeTransport, context, {
      currentRunId: context.run.id,
      status: 'thinking',
    })

    terminalOutcome = await executeClaimedRun(deps, payload, context, {
      funding, handoffLocator, deepWaterHandoffGuard, prompt, planContext,
      claimToken: claim.token, resumeState,
      recoverDurableView: claim.priorStatus === 'running' && !resumeState, ...(options.signal ? { signal: options.signal } : {}),
      invocations, streamStarted, documentStream, executionDeps, thinkingRecorder, steeringRequesterUserId,
      onLoopResult: (result) => { loop.result = result }, onSetupDone: stageClock.markSetupDone,
    })
  } catch (caughtError) {
    try {
      await handleRunFailurePath(deps, payload, context, {
        caughtError,
        deepWaterHandoffGuard,
        documentStream,
        handoffLocator,
        invocations,
        planContext,
        queueAttempt,
        streamStarted,
        thinkingRecorder,
      })
    } catch (failureError) {
      // A fenced-out executor stops here and the job is acked: another executor
      // owns this run and will write its outcome, so neither a failure status
      // from this one nor a queue redelivery is wanted. Every other error keeps
      // the failure path's own contract (terminalize, or rethrow for a retry).
      if (failureError instanceof RunDrainedError) {
        // Hand the run back before the throw reaches the queue, so the nacked
        // job's next claimant does not have to wait out the takeover window to
        // pick up a run this worker has already stopped executing. It resumes
        // from the most recent crash checkpoint that became durable — normally
        // the boundary the loop stopped at, but a write that was skipped, fenced
        // out or failed leaves an older one, or none, and then the run replays
        // from its prompt (`createCrashCheckpointWriter`).
        heartbeat?.stop()
        heartbeat = null
        const handedBack = await handBackRunExecutionForRetry(deps.prisma, context.run.id)
        if (!handedBack) {
          console.warn(
            `[worker] run ${context.run.id} was already handed to another executor during drain`,
          )
          return
        }
        console.log(
          `[worker] draining: handed run ${context.run.id} back at its crash checkpoint`,
        )
        throw failureError
      }
      if (
        failureError instanceof QueueRetryAfterError
        || shouldRetryRunWithoutTerminalizing(failureError, queueAttempt)
      ) {
        // This throw deliberately nacks the queue job. Stop this execution's
        // heartbeat and release its fenced run claim first, otherwise the
        // immediately re-delivered queue attempt sees a fresh heartbeat,
        // mistakes this stopped executor for a live one, and acknowledges the
        // retry without doing any work. The hand-back leaves both crash state
        // and tool-effect claims intact for the successor.
        heartbeat?.stop()
        heartbeat = null
        const handedBack = await handBackRunExecutionForRetry(deps.prisma, context.run.id)
        if (!handedBack) {
          console.warn(
            `[worker] run ${context.run.id} was already claimed by another executor during retry`,
          )
          return
        }
        console.log(
          `[worker] retrying: handed run ${context.run.id} back at its crash checkpoint`,
        )
        throw failureError
      }
      if (!(failureError instanceof RunFencedError)) {
        // The failure path wrote the terminal state before rethrowing; time it.
        terminalOutcome = await readRunTerminalOutcome(deps.prisma, context.run.id)
        throw failureError
      }
      console.warn(
        `[worker] run ${context.run.id} finished on another executor; nothing written here`,
      )
    }
  } finally {
    // The claim this executor no longer needs. (The fencing token itself needs
    // no cleanup: it lives in this job's async context and goes with it.)
    heartbeat?.stop()
    // Flush whatever thought process is still buffered, on every exit path
    // (completion, classified stop, crash, retry-throw). Idempotent and
    // error-swallowing by construction, so it can never mask a run outcome.
    await thinkingRecorder.close()
    await documentStream.close()

    // Record the run's timing (`run.timing` totals and `run.stages`) at every
    // terminal state (completion and failure), reusing timestamps the run
    // already produced. Skipped when the run never reached terminal in this
    // execution: a pre-claim early return (`claimedAt` null) or a retry-throw
    // that leaves the run `running` (`terminalOutcome` null). Best-effort
    // inside: a timing write must never turn a finished run into a failed one.
    if (claimedAt && terminalOutcome) {
      await recordRunTimingEvents(deps.prisma, {
        claimedAt, clock: stageClock, context, finishedAt: new Date(), outcome: terminalOutcome,
        toolCount: loop.result?.toolCallsUsed ?? 0, toolMs: loop.result?.toolMs ?? 0,
        triggerMessageAt: message.createdAt,
      })
    }
  }
}
