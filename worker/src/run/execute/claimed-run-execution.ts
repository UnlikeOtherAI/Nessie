import { restoreInvestigations } from './investigation-receipts.js'
import { readContextView } from './context-state-store.js'
import { assertSnapshotIncludesView, inheritedInvestigationsForRun } from './context-investigations.js'
import { admitNarrativeInvestigations } from './narrative-investigation.js'
import type { DeepWaterHandoffRunLocator, InvocationRecord } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { LoopResult } from '../agentic-loop.js'
import type { DeepWaterHandoffGuard } from '../deepwater-handoff-guard.js'
import { resolveCacheReadWeight, resolveRunJobBudget } from '../run-budget.js'
import { runExecutionAgentLoop } from './agent-loop.js'
import { isInteractiveRun } from './continuation.js'
import { createCrashCheckpointWriter, type loadCrashCheckpoint } from './crash-checkpoint.js'
import { loadGlobalAgentCatalogueBlock } from './global-agent-catalogue.js'
import { assertExecutorHoldsRun } from './lifecycle.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import type { AdmittedRunFunding } from './run-funding-admission.js'
import { createRunInference } from './run-inference.js'
import { watchRunControl, type RunControlWatch } from './run-control.js'
import { handleRunLoopOutcome } from './run-outcome.js'
import type { RunRecorders } from './run-recorders.js'
import { prepareRunExecution, runArmToolIds } from './run-setup.js'
import { steeringProbeOf } from './run-steering.js'
import { WIND_DOWN_INSTRUCTION } from './run-stop.js'
import { RUN_RESUMED_INSTRUCTION } from './run-resume-notice.js'
import type { ExecutionDependencies, RunContext, RunPlanContext } from './types.js'
import { organisationModelTeamId } from './organisation-model.js'
import { resolveUtilityModel } from './utility-model.js'
import { isTemporaryRunAuthorityFailure } from '../run-live-authority.js'
import { resumedTriggerWords } from './trigger-words.js'
import { checkCfoRunFinanceTermsRefusal } from './finance-terms-gate.js'

/** Execute a claimed run through the sole setup, inference, loop and outcome path. */
export const executeClaimedRun = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  input: RunRecorders & {
    funding: AdmittedRunFunding
    handoffLocator: DeepWaterHandoffRunLocator | null
    deepWaterHandoffGuard: DeepWaterHandoffGuard
    prompt: string
    /** The trigger message's own words when the run is asked in them (`RunRequest`, `trigger-words.ts`). */
    messageWords: string | null
    /** The message the run was asked in (`prepareRunExecution`). */
    trigger: { id: string; rootMessageId: string | null; createdAt?: Date | null }
    planContext: RunPlanContext
    claimToken: string
    resumeState: Awaited<ReturnType<typeof loadCrashCheckpoint>>
    recoverDurableView: boolean
    signal?: AbortSignal
    invocations: InvocationRecord[]
    /** What the claim stored as `Run.steeringRequesterUserId` (`steeringRequesterOf`). */
    steeringRequesterUserId: string | null
    streamStarted: boolean
    onLoopResult: (result: LoopResult) => void
    /** Timing only: setup is done and the first model call is next (`run.stages`). */
    onSetupDone: () => void
  },
) => {
  const { funding: { localLane, subscriptionBinding, organizationPays }, handoffLocator,
    deepWaterHandoffGuard,
    prompt, planContext, claimToken, resumeState, recoverDurableView, signal, invocations, streamStarted, onLoopResult,
    documentStream, executionDeps, presence, thinkingRecorder, onSetupDone, steeringRequesterUserId } = input
  if (resumeState) {
    context.loopProgress = { iterations: resumeState.iterations, toolCallsUsed: resumeState.toolCallsUsed }
  }
  const setup = await prepareRunExecution(deps, payload, context, {
    deepWaterHandoffGuard,
    isHandoffTurn: handoffLocator !== null,
    prompt,
    messageWords: input.messageWords,
    steeringWaiting: steeringProbeOf(deps, context, steeringRequesterUserId),
    trigger: input.trigger,
  }).catch(async (error: unknown) => {
    // Failure here precedes inference. Never convert a genuine crash recovery into fresh setup.
    if (!resumeState && !recoverDurableView && isTemporaryRunAuthorityFailure(error)) {
      await deps.prisma.$executeRaw`
        UPDATE runs SET setup_retry_at = started_at
        WHERE id = ${context.run.id}::uuid AND status = 'running' AND executor_token = ${claimToken}::uuid
          AND context_view_revision = 0 AND context_view IS NULL`
    }
    throw error
  })
  // A resumed run continues its checkpoint's transcript, so it holds the trigger words that checkpoint sealed.
  if (resumeState) context.triggerContentDigest = resumedTriggerWords(resumeState)

  if (resumeState || recoverDurableView) {
    const view = await readContextView(deps.prisma, context.run.id)
    if (view) {
      assertSnapshotIncludesView(view, resumeState?.investigationReceipts ?? [])
      await admitNarrativeInvestigations(deps, payload, context, inheritedInvestigationsForRun(view))
    }
    await restoreInvestigations(deps, payload, context, resumeState ?? undefined)
  }

  // A global agent's authority is generated, never written: the design
  // catalogue renders from the live tool definitions, this organisation's
  // registry rows and the Ledger model list, so a new tool is in the Agent
  // Designer's knowledge the deploy it ships. It rides as its own system
  // message after the cache-stable anchor, exactly as the memory and
  // checkpoint injections do, and is assembled only for a run whose agent has
  // a blueprint — every other run pays nothing.
  const catalogueBlock = await loadGlobalAgentCatalogueBlock(deps.prisma, context, {
    subscriptionSecrets: deps.subscriptionSecrets,
    actorContext: payload.actorContext,
    ledgerIdentity: deps.ledgerIdentity ?? null,
    resolvedToolIds: setup.resolvedToolIds,
  })
  const initialMessages = catalogueBlock
    ? [
      setup.initialMessages[0]!,
      coverProviderInputComponent(
        { content: catalogueBlock.brief, role: 'system' as const },
        'global_catalogue',
      ),
      ...setup.initialMessages.slice(1),
    ]
    : setup.initialMessages

  // Helpers (compaction, checkpoint notes, document analysis) on the
  // organisation's models run on the team's Low tier; a run on a person's own
  // model keeps every helper call on that model and its purse.
  const utilityModel = organizationPays ? await resolveUtilityModel(deps.prisma, {
    organizationId: context.channel.organizationId, teamId: organisationModelTeamId(context),
  }, context.agent.effort) : null

  // One Stop/Pause watch per execution (`run-control.ts`), started with the
  // loop: it feeds the run-scoped signal every tool call and model call of the
  // loop listens to, and is disposed the moment the loop returns, so the
  // outcome's own handover — a paused run's checkpoint — is never cut short.
  let control: RunControlWatch | undefined
  const inference = createRunInference(executionDeps, payload, context, {
    controlSignal: () => control?.current(),
    local: localLane.kind === 'local'
      ? { binding: localLane.binding, runFence: claimToken }
      : null,
    subscription: subscriptionBinding,
    thinkingRecorder,
    utilityModel,
  })

  onSetupDone()
  let reacted = false
  const financeTermsRefusal = await checkCfoRunFinanceTermsRefusal(deps.prisma, {
    actorContext: payload.actorContext,
    context,
  })
  if (financeTermsRefusal) {
    const blockedResult: LoopResult = {
      finalText: financeTermsRefusal,
      iterations: 0,
      messages: initialMessages,
      toolCallsUsed: 0,
      toolMs: 0,
      totalCostCents: 0,
      wallclockMs: 0,
      totalTokensUsed: 0,
      effectiveTokensUsed: 0,
      cacheReadTokens: 0,
      exhaustedBudget: null,
      cancelled: false,
      woundDown: false,
      invocations: [],
    }
    onLoopResult(blockedResult)
    await thinkingRecorder.close()
    await documentStream.close()
    await presence.leaveAll()
    deepWaterHandoffGuard.assertCompletion()
    return handleRunLoopOutcome(deps, payload, context, {
      documentStream,
      handoffLocator,
      inference,
      invocations,
      loopResult: blockedResult,
      planContext,
      prompt,
      reacted,
      setup,
      streamStarted,
    })
  }
  // Everything that can throw is settled before the watch starts polling.
  const crashCheckpoint = createCrashCheckpointWriter(
    deps.prisma,
    {
      agentId: context.agent.id,
      organizationId: String(context.channel.organizationId),
      rootMessageId: context.replyRootMessageId ?? null,
      runId: context.run.id,
      taskId: context.task.id,
      threadId: context.run.threadId,
    },
    claimToken, deps.atRestEncryptionKeyRing,
  )
  const budget = resolveRunJobBudget(context.agent.runLimits, payload.actorContext)
  // Resolved once per run against the model this run will actually use.
  const cacheReadWeight = await resolveCacheReadWeight(deps.prisma, {
    model: context.agent.model,
    organizationId: context.channel.organizationId,
    provider: context.agent.provider,
  })
  control = watchRunControl(deps.prisma, context.run.id)
  const loopResult = await runExecutionAgentLoop(executionDeps, payload, context, {
    allowedToolIds: setup.allowedToolIds,
    ...(signal ? { drainSignal: signal } : {}),
    runSignal: control.signal,
    ...(resumeState ? { resumeState } : {}),
    recoverDurableView,
    crashCheckpoint,
    onReacted: () => {
      reacted = true
    },
    budget,
    cacheReadWeight,
    // The loop's per-iteration probe is also where this executor finds out it
    // has been fenced out: `assertExecutorHoldsRun` throws as soon as a
    // heartbeat has seen the takeover, so the run is abandoned at the next
    // iteration boundary instead of running to the end and only then
    // discovering it cannot write the outcome.
    assertRunHeld: () => assertExecutorHoldsRun(context.run.id),
    ...runArmToolIds(setup),
    explicitGoalIntent: setup.explicitGoalIntent,
    offerMove: setup.offerMove,
    inference,
    isHandoffTurn: handoffLocator !== null,
    initialMessages,
    catalogGuides: catalogueBlock ? [catalogueBlock.guide] : [],
    catalogGuideSourceUserId: catalogueBlock?.sourceUserId ?? null,
    executorToolset: setup.executorToolset,
    invocationSink: invocations,
    deepWaterHandoffGuard,
    mcpToolset: setup.mcpToolset,
    resolvedToolIds: setup.resolvedToolIds,
    selectedOperationIds: setup.selectedOperationIds,
    steeringRequesterUserId,
    // Where the run's reading of its conversation stands: a resumed run's own
    // checkpoint says, unless an older worker wrote it; otherwise the window.
    conversation: {
      reader: setup.conversation.reader,
      watermark: resumeState && 'conversationWatermark' in resumeState
        ? resumeState.conversationWatermark ?? null : setup.conversation.watermark,
      // A resumed transcript holds the clock it was prepared with: its first round is told the time again.
      clockShownAt: resumeState || recoverDurableView ? null : setup.conversation.clockShownAt,
    },
    thinkingRecorder,
    toolPolicy: setup.toolPolicy,
    // Wind-down (spec §3a): interactive, non-handoff runs get told to finish
    // inside the reserve instead of being cut off. Scheduled/trigger runs
    // keep the silent checkpoint + auto-continue path, and handoff turns keep
    // their server-authored prompt byte-identical.
    windDownInstruction:
      isInteractiveRun(payload) && !handoffLocator ? WIND_DOWN_INSTRUCTION : null,
    // Somebody waiting is told, by the model, that the work was interrupted and resumed.
    resumeInstruction: (resumeState || recoverDurableView) && isInteractiveRun(payload) && !handoffLocator
      ? RUN_RESUMED_INSTRUCTION : null,
  }).finally(control.dispose)
  onLoopResult(loopResult)
  // The stream contract is `stream.done` LAST: flush the recorder before any
  // terminal path publishes it, or a trailing `stream.reasoning` would arrive
  // after the stream terminator (clients treat the run as live again).
  await thinkingRecorder.close()
  await documentStream.close()
  // The run is done with every page it was on: off them now, not in 30 s.
  await presence.leaveAll()
  deepWaterHandoffGuard.assertCompletion()

  return handleRunLoopOutcome(deps, payload, context, {
    documentStream,
    handoffLocator,
    inference,
    invocations,
    loopResult,
    planContext,
    prompt,
    reacted,
    setup,
    streamStarted,
  })
}
