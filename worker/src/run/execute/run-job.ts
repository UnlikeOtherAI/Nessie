import { recoverReturnError } from '../delegation/return-recovery.js'
import { DelegationReadDenied } from '../delegation/records.js'
import { stopConversationReturn } from '../delegation/stop-return.js'
import { InvestigationUnavailableError } from './investigation-note.js'
import { IndependentRunAdmissionError, runHasCurrentStartOccurrence, steeredMessageIdsOfRun } from '@nessie/db'
import { RunFundingChanged } from './subscription-binding.js'
import { TicketQuestionClaimBusy } from './ticket-question-claim.js'
import { admitNarrativeInvestigations, readNarrativeAncestry } from './narrative-investigation.js'
import { revalidateInvestigation } from './investigation-receipts.js'
import { createConversationRunAuthority } from './nested-manual-authority.js'
import { lockPresencePublication, presenceSourceFor } from './shared-presence-authority.js'
import { admitContextAgentCore } from './agent-core-admission.js'
import { admitRunSkills } from './run-skill-admission.js'
import { TicketHostReconnecting } from './ticket-host-reconnect.js'
import { admitRunFunding } from './run-funding-admission.js'
import { observeRunBudget } from './budget-alert.js'
import { admitOrganisationModelWindow } from './organisation-model.js'
import { executeClaimedRun } from './claimed-run-execution.js'
import { admitReplyCheckpoint } from './reply-checkpoint-admission.js'
import { completeModelReplacementProbe } from './model-replacement-probe.js'
import { parseProjectId, type RunExecuteJobPayload } from '@nessie/schemas'
import {
  createDeepWaterHandoffGuard,
  DeepWaterHandoffInvariantError,
} from '../deepwater-handoff-guard.js'
import { ensureRunPlanContext, markRunPlanStarted } from '../plans.js'
import type { QueueAttempt } from '../tool-execution-errors.js'
import { createRunStageClock } from './run-timing.js'
import { runExternalConversation } from '../external-conversation.js'
import {
  setAgentStatus,
  updateTaskStatus,
  withRunExecutorFence,
} from './lifecycle.js'
import { validateRunActorContext } from './policy.js'
import { publishAgentStatus, publishRunUpdated, publishTaskUpdated } from './realtime.js'
import { buildScopes } from './scopes.js'
import { createRunRecorders } from './run-recorders.js'
import type { ExecutionDependencies } from './types.js'
import { assertGlobalAgentRunPlacement } from './global-agent-placement.js'
import { assertPrivateAgentExecutionPlacement } from './private-agent-placement.js'
import { resolveRunKickoffPrompt } from './run-kickoff-prompt.js'
import { messageRequest, otherRequest, type RunRequest } from './trigger-words.js'
import { loadCrashCheckpoint } from './crash-checkpoint.js'
import { admitTriggerMessageLineage } from './private-conversation-lineage.js'
import { revalidateChannelPolicyRun } from './channel-policy-admission.js'
import { persistCurrentRunBasis } from './agent-message.js'
import { admitRunJob, resolveRunJobPlacement } from './run-job-admission.js'
import { claimAndStartRunJob } from './run-job-claim.js'
import { answerOutsideAgentHours } from './agent-hours-answer.js'
import { createRunJobState, finishRunJob, settleRunJobError } from './run-job-dispositions.js'

// A `run.execute` job, from admission to its last disposition. The three
// phases live beside it: `run-job-admission.ts` decides whether there is still
// a run to execute and where its reply lands, `run-job-claim.ts` takes the
// fenced claim and announces the start, and `run-job-dispositions.ts` settles
// every exit.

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
): Promise<void> => {
  // A competing pin rolls back our claim. Even on the last queue attempt,
  // retry admission once with a fresh observation before settling the run.
  const execute = (refreshed: boolean) => withRunExecutorFence(payload.runId, async () => {
    try {
      await runJobUnderFence(deps, payload, queueAttempt, options, refreshed)
    } catch (error) {
      if (error instanceof RunFundingChanged && !refreshed) throw error
      await recoverReturnError(deps.prisma, payload.runId, queueAttempt, error)
    }
  })
  try {
    await execute(false)
  } catch (error) {
    if (!(error instanceof RunFundingChanged)) throw error
    await execute(true)
  }
}

const runJobUnderFence = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  queueAttempt: QueueAttempt,
  options: { signal?: AbortSignal },
  refreshed: boolean,
): Promise<void> => {
  // A voice contribution can arrive during the turn. Once admitted, keep the
  // restriction through every later authority refresh, including tool calls.
  let voiceHandoff = false
  const assertHumanAuthority = createConversationRunAuthority(deps, payload.actorContext, payload.runId,
    () => { voiceHandoff = true })
  deps = { ...deps, assertHumanAuthority }
  const admitted = await admitRunJob(deps, payload, queueAttempt)
  if (!admitted) return
  const { context, message } = admitted
  if (presenceSourceFor(payload.actorContext)) {
    context.authorizePresencePost = tx => lockPresencePublication(tx, payload.actorContext)
  }
  // Project routes this physical turn; it is not part of the human authority
  // receipt. Keep the actor (and its opaque receipt) while replacing only the
  // ambient session project before funding, provider headers and usage writes.
  payload.actorContext.tenant = {
    ...payload.actorContext.tenant,
    projectId: context.channel.projectId ? parseProjectId(context.channel.projectId) : undefined,
  }
  context.voiceHandoff = voiceHandoff
  context.assertHumanAuthority = async () => {
    const authority = await assertHumanAuthority()
    context.voiceHandoff = voiceHandoff
    return authority
  }
  context.uoaAssuranceResolver = deps.uoaAssuranceResolver
  context.personDisplays = deps.personDisplays
  context.humanAuthorityAdmission = deps.humanAuthorityAdmission

  // What the run is asked: the message's own words as read here, or the override's (`trigger-words.ts`).
  let request: RunRequest = payload.promptOverride === undefined
    ? messageRequest(message.content) : otherRequest(payload.promptOverride)
  const state = createRunJobState()
  // Caller-owned invocation accumulator. The agent loop pushes every inference
  // invocation here live, so a run that throws mid-loop (crash/abort) still
  // carries its partial token spend — the failure path persists it so failed
  // spend stays attributable in the local ledger (buzz #1659). The stage clock
  // owns it so `run.stages` knows when each call returned (see run-timing.ts).
  const stageClock = createRunStageClock()
  const { invocations } = stageClock
  if (admitted.outsideHours) {
    const current = await runHasCurrentStartOccurrence(deps.prisma, context.run.id)
    if ((await admitted.cancel())?.unstoppedPending && current) {
      await resolveRunJobPlacement(deps, payload, admitted)
      await answerOutsideAgentHours(deps, context, message, admitted.outsideHours)
    }
    return
  }
  const { handoffLocator, handoffMarker } = await resolveRunJobPlacement(deps, payload, admitted)

  // Both live recorders, created before the `try` and closed in its `finally`:
  // they must exist before the first provider chunk, and every exit path —
  // completion, classified stop, crash, drain — has to settle them.
  const { documentStream, executionDeps, presence, thinkingRecorder } = createRunRecorders(
    deps,
    context,
    payload.actorContext,
  )

  let claimedUnstarted = false
  try {
    // Trigger and classifier input may be outside the recent transcript. Admit
    // both before checking the policy author's current right to read the prompt.
    // Malformed saved lineage goes through the terminal failure path as well.
    if (payload.actorContext.actionContext.purpose !== 'channel.policy') {
      await admitTriggerMessageLineage(deps.prisma, context.consumedSources, message)
    }
    payload = await revalidateChannelPolicyRun(deps.prisma, payload, context)
    await assertHumanAuthority()
    context.assertInvestigationCurrent = () => revalidateInvestigation(deps, payload, context)
    await admitNarrativeInvestigations(deps, payload, context, await readNarrativeAncestry(deps, context))
    await assertPrivateAgentExecutionPlacement(deps.prisma, context, payload, deps.humanAuthorityAdmission)
    assertGlobalAgentRunPlacement(context)
    await admitContextAgentCore(deps.prisma, payload, context)
    // External-agent turns bypass the inference loop entirely: the driver
    // proxies the message to the external product. Placement is still checked
    // first so a malformed private binding cannot reach any provider.
    if (
      context.agent.executionMode === 'external_mcp'
      && handoffMarker.kind === 'none'
    ) {
      if (!await runHasCurrentStartOccurrence(deps.prisma, context.run.id)) throw new IndependentRunAdmissionError()
      await runExternalConversation(deps, payload, context, request.prompt)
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
    state.deepWaterHandoffGuard = await createDeepWaterHandoffGuard({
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
    const claim = await claimAndStartRunJob(deps, payload, context, state, {
      handoffLocator, message, subscriptionBinding, onBusyTicket: queueAttempt.onBusyTicket,
    })
    if (!claim) return
    claimedUnstarted = claim.priorStatus === 'pending'
    if (!await runHasCurrentStartOccurrence(deps.prisma, context.run.id)) throw new IndependentRunAdmissionError()
    // Only the winner may send budget alerts or ask Ledger for model limits.
    if (funding.organizationPays) {
      await observeRunBudget(deps, context, payload)
      await admitOrganisationModelWindow(deps, payload, context)
    }
    if (context.ticketQuestionWorkId) request = messageRequest(message.content)
    await admitRunSkills(deps.prisma, context)

    if (await completeModelReplacementProbe(executionDeps, payload, context, {
      metadata: message.metadata, subscription: subscriptionBinding, thinkingRecorder, invocations,
      ...(options.signal ? { signal: options.signal } : {}),
      onPlan: (plan) => { claimedUnstarted = false; state.beforeFirstDispatch = false; state.planContext = plan },
    })) {
      state.terminalOutcome = 'completed'
      return
    }

    request = await resolveRunKickoffPrompt(deps.prisma, context, {
      actorContext: payload.actorContext,
      messageId: payload.messageId,
      metadata: message.metadata,
      request,
    }, { humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver })
    claimedUnstarted = false
    // Only a reclaimed running turn restores its own crash snapshot or working view.
    const resumeState = claim.priorStatus === 'running'
      ? await loadCrashCheckpoint(deps.prisma, context.run.id, deps.atRestEncryptionKeyRing)
      : null
    // Only a fenced setup hand-back can resume without a transcript. A snapshot or
    // a mid-run steering claim always requires the existing strict replay checks.
    const retrySetup = claim.retrySetup && !resumeState
      && !(await steeredMessageIdsOfRun(deps.prisma, context.run.id, { requireIntactClaims: true })).length
    if (resumeState) stageClock.carryOver(resumeState.invocations)
    if (claim.priorStatus === 'running' && !retrySetup) {
      state.beforeFirstDispatch = false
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
    const planContext = await ensureRunPlanContext(deps.prisma, {
      agentId: context.agent.id,
      channelId: context.channel.id,
      createdByActorId: payload.actorContext.actor.actorId,
      createdByActorType: payload.actorContext.actor.actorType,
      goal: request.prompt,
      organizationId: context.channel.organizationId,
      runId: context.run.id,
    })
    state.planContext = planContext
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

    state.terminalOutcome = await executeClaimedRun(deps, payload, context, {
      funding, handoffLocator, deepWaterHandoffGuard: state.deepWaterHandoffGuard, ...request, planContext,
      trigger: { id: payload.messageId, rootMessageId: message.rootMessageId, createdAt: message.createdAt },
      claimToken: claim.token, resumeState,
      recoverDurableView: claim.priorStatus === 'running' && !resumeState && !retrySetup,
      ...(options.signal ? { signal: options.signal } : {}),
      invocations, streamStarted: state.streamStarted, documentStream, executionDeps, presence, thinkingRecorder,
      steeringRequesterUserId: claim.steeringRequesterUserId,
      onDispatch: () => { state.beforeFirstDispatch = false },
      onLoopResult: (result) => { state.beforeFirstDispatch = false; state.loopResult = result },
      onSetupDone: stageClock.markSetupDone,
    })
  } catch (caughtError) {
    if (caughtError instanceof TicketQuestionClaimBusy || caughtError instanceof TicketHostReconnecting) {
      throw caughtError
    }
    // A stale funding read gets a fresh admission, within the original job budget.
    if (caughtError instanceof RunFundingChanged && (!refreshed || queueAttempt.attempt < queueAttempt.maxAttempts)) {
      throw caughtError
    }
    if (context.conversationReturn && (caughtError instanceof DelegationReadDenied
      || caughtError instanceof InvestigationUnavailableError)) {
      await stopConversationReturn(deps.prisma, context.conversationReturn, context.run, 'cancelled', {
        humanAuthority: deps.humanAuthorityAdmission, realtimeTransport: deps.realtimeTransport,
      }, undefined, context)
      state.terminalOutcome = 'cancelled'
      return
    }
    if (caughtError instanceof IndependentRunAdmissionError) {
      // A scheduled checklist can lose admission while waiting for its lock.
      const cancellation = claimedUnstarted ? { claimedUnstarted } : {}
      if (await admitted.cancel(cancellation, state.streamStarted)) state.terminalOutcome = 'cancelled'
      return
    }
    await settleRunJobError(deps, payload, context, state, {
      caughtError, documentStream, handoffLocator, invocations, presence, queueAttempt, thinkingRecorder,
    })
  } finally {
    await finishRunJob(deps, context, state, {
      documentStream, payload, presence, stageClock, thinkingRecorder, triggerMessageAt: message.createdAt,
    })
  }
}
