import { createDiscoveryContinuation } from './discovery-continuation.js'
import { providerInputAdapterOf } from './execute/provenanced-provider-input.js'
import { buildLoopResult } from './loop-result.js'
import type { InvocationRecord, ProviderToolCall } from '@nessie/runtime'
import { redactDetectedSecrets } from '@nessie/schemas'
import { resolveLoopCompletion } from './loop-completion.js'
import { redactMessageContent } from './message-redaction.js'
import { appendClosedToolExchange, createLoopContextMaintenance, createLoopTranscript,
  persistMachineWaitContext, persistLoopTerminalContext }
  from './loop-working-context.js'
import {
  createDrainGate,
  createToolExecutionRecorder,
  restoreCompactionGovernor,
  type DrainGate,
  type LoopResumeState,
} from './loop-resume.js'
import { createRetryBudget } from './error-classification.js'
import { isRootAllowanceExhausted, rootInputAllowanceDenied } from './root-allowance-stop.js'
import { callInferenceWithRetry } from './inference-retry.js'
import { estimateToolSchemaTokens } from './context-management.js'
import { resolveOutputAdmission } from './output-admission.js'
import {
  DEFAULT_CACHE_READ_WEIGHT,
  meterSpend,
  shouldWindDown,
  type BudgetExhaustionReason,
  type SpendTotals,
} from './loop-budget.js'
import { buildContextPlan, createCompactionGovernor } from './context-window.js'
import { ToolCircuitBreaker } from './circuit-breaker.js'
import { restoreLoopCounts } from './tool-loop-detection.js'
import {
  executeToolBatch,
  type ExecutedToolResult,
  type AgentCardSuspension,
  type ToolApprovalSuspension,
} from './tool-batch.js'
import { type AgenticLoopInput, type LoopResult } from './agentic-loop-types.js'
import { coverProviderInputComponent } from './execute/provenanced-provider-input.js'
import { restoreOutputFinalizationState } from './output-finalization.js'

export {
  EMPTY_OUTPUT_FINALIZATION_INSTRUCTION,
  EMPTY_OUTPUT_TERMINAL_MESSAGE,
  OUTPUT_LENGTH_FINALIZATION_INSTRUCTION,
  OUTPUT_LENGTH_UNFINISHED_WORK_INSTRUCTION,
} from './output-finalization.js'

export type { BudgetExhaustionReason, BudgetLimits } from './loop-budget.js'

export type { LoopCallbacks, LoopResult } from './agentic-loop-types.js'

export const runAgenticLoop = async (input: AgenticLoopInput): Promise<LoopResult> => {
  const { budget, callbacks, executeTool, prepareTool } = input
  const cacheReadWeight = input.cacheReadWeight ?? DEFAULT_CACHE_READ_WEIGHT
  const resume = input.resume ?? null
  const messages = createLoopTranscript(input)
  const discovery = createDiscoveryContinuation(resume?.discoveryContinuation, input.normalizeToolName)
  const allInvocations: InvocationRecord[] = input.invocationSink ?? []
  if (resume) allInvocations.push(...resume.invocations)
  const signatureCounts = restoreLoopCounts(resume?.signatureCounts)
  const drainGate: DrainGate = createDrainGate(input.drainSignal)
  const retryBudget = createRetryBudget(6)
  retryBudget.remaining = Math.max(0, retryBudget.total - (resume?.retriesUsed ?? 0))
  const initialToolSchemaTokens = estimateToolSchemaTokens(input.tools)
  const circuitBreaker = new ToolCircuitBreaker()
  circuitBreaker.restore(resume?.toolFailureCounts ?? {})
  let contextPlan = input.contextPlan
    ?? buildContextPlan({ model: null, toolSchemaTokens: initialToolSchemaTokens })
  const compactionGovernor = createCompactionGovernor(contextPlan)
  if (resume) restoreCompactionGovernor(compactionGovernor, resume)

  let iterations = resume?.iterations ?? 0
  // The streak is not checkpointed: a resumed run starts it again, which costs three reviews at most.
  const followUp = { attempts: resume?.followUpAttempts ?? 0, withoutWork: 0 }
  let toolCallsUsed = resume?.toolCallsUsed ?? 0
  let pendingToolResults: ExecutedToolResult[] | null = null
  let totalToolMs = resume?.toolMs ?? 0
  let spend: SpendTotals = meterSpend(allInvocations, cacheReadWeight)
  let woundDown = resume?.woundDown ?? false
  let resumeNoticePending = Boolean(input.resumeInstruction)
  // A delivered card excuses an empty final answer; a resumed run may close it.
  let deliveredToConversation = false
  // Re-enter the recorded pending batch without repeating its paid inference.
  let resumedToolCalls: ProviderToolCall[] | null = resume?.pendingToolCalls ?? null
  // A prepared call is part of the admitted transcript and runs before inference.
  let preparedBatchPending = !resume && !!input.preparedToolCalls?.length
  if (preparedBatchPending) resumedToolCalls = input.preparedToolCalls!
  // Mirror the governor state into checkpoints so a reclaimed run keeps both
  // the attempt ceiling and the two-iteration cooldown.
  let compactionAttempts = resume?.compactionAttempts ?? 0
  let compactionLastIteration: number | null = resume?.compactionLastIteration ?? null
  let budgetRecoveryAttempted = resume?.budgetRecoveryAttempted ?? false
  // New checkpoints retain legacy markers during a rolling worker deploy.
  const outputFinalization = restoreOutputFinalizationState(resume ?? {})
  // Keep the partial answer for every budget/cancel exit.
  let lastAssistantText = resume?.lastAssistantText ?? ''
  const priorElapsedMs = resume?.elapsedMs ?? 0
  const startTime = Date.now()

  const elapsed = (): number => priorElapsedMs + (Date.now() - startTime)

  // The batch currently dispatching, and the loop-detection and breaker
  // counters as they stood when it started. `executeToolBatch` mutates both
  // live as it runs, so a snapshot taken part-way through must carry the counts
  // the batch began with or a re-entry would count the same calls twice.
  let inFlightToolCalls: ProviderToolCall[] | null = null
  let boundarySignatureCounts: Record<string, number> = Object.fromEntries(signatureCounts)
  let boundaryToolFailureCounts: Record<string, number> = {
    ...(resume?.toolFailureCounts ?? {}),
  }
  const markDispatchBoundary = (pending: ProviderToolCall[] | null): void => {
    inFlightToolCalls = pending
    boundarySignatureCounts = Object.fromEntries(signatureCounts)
    boundaryToolFailureCounts = circuitBreaker.snapshot()
  }

  // The loop's whole working state, as a crash checkpoint records it.
  const snapshot = (): LoopResumeState => ({
    ...(input.getToolSnapshot ? { activeToolIds: input.getToolSnapshot().activeIds,
      activeCatalogRevision: input.getToolSnapshot().revision } : {}),
    ...(input.getLocalProgramSources ? { localProgramSources: input.getLocalProgramSources() } : {}),
    ...(input.arrivals ? { conversationWatermark: input.arrivals.watermark() } : {}),
    followUpAttempts: followUp.attempts,
    ...(input.reviewDiscovery ? { discoveryContinuation: discovery.snapshot() } : {}),
    budgetRecoveryAttempted,
    compactionAttempts,
    compactionLastIteration,
    elapsedMs: elapsed(),
    invocations: allInvocations,
    iterations,
    lastAssistantText,
    outputFinalizationUsed: outputFinalization.used,
    outputFinalizationPending: outputFinalization.pending,
    outputFinalizationNoTools: outputFinalization.noTools,
    outputFinalizationReason: outputFinalization.reason,
    // Older rolling workers see the recovery as already spent too.
    lengthFinalizationUsed: outputFinalization.used,
    lengthFinalizationPending: outputFinalization.pending,
    messages,
    pendingToolCalls: inFlightToolCalls,
    retriesUsed: retryBudget.total - retryBudget.remaining,
    signatureCounts: boundarySignatureCounts,
    toolCallsUsed,
    toolFailureCounts: boundaryToolFailureCounts,
    toolMs: totalToolMs,
    toolResults: toolRecorder.recorded(),
    woundDown,
  })
  const checkpoint = async (): Promise<void> => {
    await callbacks.onCheckpoint?.(snapshot())
  }

  // Tool results this run has already recorded, so a re-entered batch answers
  // them from the record instead of dispatching them a second time.
  //
  // Deliberately weaker than "a tool runs at most once per run". A result only
  // suppresses a re-execution once its record reached storage, and this loop is
  // never told whether it did: `onCheckpoint` may persist nothing at all (a
  // delegate sub-agent supplies no sink), and where it does, the write can be
  // skipped, fenced out or fail. The exact scope, and the window that stays
  // open even when every write lands, are stated once at
  // `createToolExecutionRecorder` in ./loop-resume.ts.
  const toolRecorder = createToolExecutionRecorder({
    executeTool: (name, args, id, signal) =>
      Promise.resolve(discovery.deferred(name, args, id) ?? executeTool(name, args, id, signal)),
    onRecorded: () => checkpoint(),
    ...(prepareTool ? { prepareTool: async (name, args, id) => {
      const deferred = discovery.deferred(name, args, id)
      return deferred ? { kind: 'execute' as const, execute: async () => deferred } : prepareTool(name, args, id)
    } } : {}),
    ...(resume?.toolResults ? { restored: resume.toolResults } : {}),
  })

  let inputAllowanceDenied = false
  // Every exit saves the admitted working transcript and physical totals.
  const finish = async (
    exhaustedBudget: BudgetExhaustionReason | null,
    finalText: string = lastAssistantText,
    cancelled = false,
    pendingApproval: ToolApprovalSuspension | null = null,
    pendingInput: AgentCardSuspension | null = null,
    incompleteReason: LoopResult['incompleteReason'] = null,
  ): Promise<LoopResult> => {
    await persistLoopTerminalContext(input, messages, finalText)
    const result = buildLoopResult({ spend, invocations: allInvocations, iterations, messages,
    toolCallsUsed, toolMs: totalToolMs, wallclockMs: elapsed(), woundDown },
  exhaustedBudget, finalText, cancelled, pendingApproval, pendingInput, incompleteReason)
    return { ...result, ...(inputAllowanceDenied ? { rootInputAllowanceDenied: true } : {}) }
  }
  // Cooperative cancellation preserves the partial answer at every safe boundary.
  const cancellationRequested = async (): Promise<boolean> =>
    input.checkCancelled ? input.checkCancelled() : false
  // Pause is read where cancel is, after it, so a cancel requested as well
  // wins. The caller turns the exit into a checkpointed handover (`run-stop.ts`).
  const pauseRequested = async (): Promise<boolean> =>
    input.checkPaused ? input.checkPaused() : false
  const paused = async (): Promise<LoopResult> => ({ ...await finish(null), paused: true })

  const stop = async (reason: BudgetExhaustionReason): Promise<LoopResult> => {
    await callbacks.onBudgetExhausted(reason)
    return finish(reason)
  }
  // Stop or Pause aborts the model call in flight through `input.runSignal`.
  // Whatever that call threw on its way out, the same flags the boundaries read
  // decide the exit, so an interruption never reads as a failed run.
  const interruptedExit = async (error: unknown): Promise<{ exit: LoopResult }> => {
    if (input.runSignal?.aborted) {
      if (await cancellationRequested()) return { exit: await finish(null, lastAssistantText, true) }
      if (await pauseRequested()) return { exit: await paused() }
    }
    throw error
  }

  const maintainContext = createLoopContextMaintenance(input, {
    messages, governor: compactionGovernor, getPlan: () => contextPlan,
    recordAttempt: iteration => { compactionAttempts += 1; compactionLastIteration = iteration },
    checkpoint,
  })

  while (true) {
    // Drain before cancel: a stopping worker has already written this run's
    // checkpoint and has seconds, not minutes, to hand it over.
    drainGate.assert()
    if (await cancellationRequested()) {
      return finish(null, lastAssistantText, true)
    }

    if (await input.checkWorkSettled?.()) return finish(null)
    // Re-enter recorded calls without inserting turns into their open exchange.
    const reenteredToolCalls = resumedToolCalls
    resumedToolCalls = null
    // A pause keeps the run's place, so it waits for a re-entered batch to be
    // answered first: that batch's calls are already in the transcript.
    if (!reenteredToolCalls && await pauseRequested()) return paused()

    // The iteration top, the one boundary where what reached the run joins it:
    // the person's steers and every message that arrived in its conversation
    // since it last read — after a settled batch, the completion review's
    // `continuing` hop, or the setup before the first inference — so the next
    // inference, and the compaction before it, holds them. Only once every stop
    // above has passed, so a run about to end takes nothing it would not
    // answer; never on a pass re-entering a batch, whose open exchange takes no
    // turns, nor while provider-output recovery is pending. An advisory effort
    // reminder never withholds new instructions.
    if (!reenteredToolCalls && !outputFinalization.pending && input.arrivals) {
      const turns = await drainGate.expiry(input.arrivals.deliver(
        (turns) => ({ ...snapshot(), messages: [...messages, ...turns],
          ...(turns.some(turn => providerInputAdapterOf(turn) === 'steering_message')
            ? { discoveryContinuation: { ignoredThrough: Object.keys(toolRecorder.recorded()).at(-1),
              reviews: 0, allowedThrough: 0 } } : {}) })))
      messages.push(...turns)
      if (turns.some(turn => providerInputAdapterOf(turn) === 'steering_message')) discovery.reset(toolRecorder.recorded())
    }
    // Delivery can settle during drain grace, including after a rolled-back
    // append. Hand over before advancing the checkpoint or asking the model.
    drainGate.assert()

    // A takeover tells the model once, before the first turn it is asked for.
    if (!reenteredToolCalls && resumeNoticePending) {
      resumeNoticePending = false
      messages.push(coverProviderInputComponent({ content: input.resumeInstruction!, role: 'user' },
        'loop_instruction'))
    }

    // One advisory effort reminder; authorized work continues after the target.
    if (!reenteredToolCalls && input.windDownInstruction && !woundDown && shouldWindDown(budget, {
      effectiveTokensUsed: spend.effectiveTokensUsed,
      elapsedMs: elapsed(),
      iterations,
      toolCallsUsed,
      totalCostCents: spend.totalCostCents,
    })) {
      woundDown = true
      messages.push(coverProviderInputComponent(
        { content: input.windDownInstruction, role: 'system' },
        'wind_down',
      ))
      input.onWindDown?.()
    }

    if (input.checkBudgetBlocked && (await input.checkBudgetBlocked())) {
      return stop('org_budget_blocked')
    }

    let toolCalls: ProviderToolCall[]
    if (reenteredToolCalls) {
      // The iteration that produced these calls was already counted and its
      // inference already paid for and recorded in `messages`. Re-entering asks
      // the provider nothing.
      toolCalls = reenteredToolCalls
    } else {
      const toolSnapshot = input.getToolSnapshot?.()
      const toolSchemaTokens = toolSnapshot?.schemaTokens ?? initialToolSchemaTokens
      if (input.contextPlanForTools) contextPlan = input.contextPlanForTools(toolSchemaTokens)
      iterations += 1
      await callbacks.onIterationStart(iterations)

      if (input.contextController) {
        const prepared = await input.contextController.prepare(messages)
        messages.splice(0, messages.length, ...prepared)
        await checkpoint()
      }
      const maintained = await maintainContext(iterations).then(() => null, interruptedExit)
      if (maintained) return maintained.exit
      // Utility compaction is metered inference. Even a failed compaction call
      // may have usage in the shared sink, so re-check every budget dimension
      // before allowing the main model call.
      spend = meterSpend(allInvocations, cacheReadWeight)

      const finalizationPending = outputFinalization.pending
      const activeToolSchemaTokens = finalizationPending && outputFinalization.noTools ? 0 : toolSchemaTokens
      const admission = () => resolveOutputAdmission({
        contextPlan,
        effectiveTokensUsed: spend.effectiveTokensUsed,
        maxOutputTokens: input.maxOutputTokens,
        maxRunTokens: budget.maxTokens,
        messages,
        toolSchemaTokens: activeToolSchemaTokens,
      })
      let currentAdmission = admission()
      // Compact before inference when the answer reserve makes the transcript unsafe.
      if (currentAdmission.requiresCompaction
        // Do not trim away a caller's sole prompt when no compactor is available.
        && (currentAdmission.requestedOutputTokens !== 0 || input.compactContext)
        && (currentAdmission.requestedOutputTokens !== 0 || !budgetRecoveryAttempted)
        && compactionLastIteration !== iterations) {
        if (currentAdmission.requestedOutputTokens === 0) budgetRecoveryAttempted = true
        const recovered = await maintainContext(
          iterations,
          true,
          currentAdmission.compactionTargetTokens ?? contextPlan.targetTokens,
        ).then(() => null, interruptedExit)
        if (recovered) return recovered.exit
        // Re-admit the utility spend and rebuilt note before the main call.
        spend = meterSpend(allInvocations, cacheReadWeight)
        await checkpoint()
        currentAdmission = admission()
      }
      if (currentAdmission.requestedOutputTokens !== undefined
        && currentAdmission.requestedOutputTokens < 1) return stop('tokens')

      // The iteration boundary: the previous batch has fully settled and the
      // transcript that will be sent is assembled, so this is the state a
      // re-claiming executor should pick up.
      markDispatchBoundary(null)
      await checkpoint()

      // Measured after compaction, so the gate judges the context that will
      // actually be sent rather than the one that was about to be folded away.
      if (await input.checkWorkSettled?.()) return finish(null)
      const captured = pendingToolResults
        ? { toolResults: pendingToolResults }
        : undefined
      pendingToolResults = null
      const result = await drainGate.expiry(callInferenceWithRetry(
        messages,
        (inferenceMessages) => input.runInference(
          inferenceMessages,
          captured,
          {
            ...(currentAdmission.requestedOutputTokens === undefined
              ? {}
              : { maxOutputTokens: currentAdmission.requestedOutputTokens }),
            ...(finalizationPending && outputFinalization.noTools ? { noTools: true } : {}),
          },
          toolSnapshot,
        ),
        retryBudget,
        contextPlan.targetTokens,
      )).catch((error: unknown) => {
        if (isRootAllowanceExhausted(error)) { inputAllowanceDenied = rootInputAllowanceDenied(error); return null }
        return interruptedExit(error)
      })
      if (!result) return stop('root_allowance')
      if ('exit' in result) return result.exit
      allInvocations.push(...result.invocations)
      spend = meterSpend(allInvocations, cacheReadWeight)
      const safeOutputText = redactDetectedSecrets(result.outputText)
      if (safeOutputText) {
        lastAssistantText = safeOutputText
      }

      if (await cancellationRequested()) return finish(null, lastAssistantText, true)
      if (await pauseRequested()) return paused()
      if (await input.checkWorkSettled?.()) return finish(null)

      const completion = await drainGate.expiry(resolveLoopCompletion({
        allInvocations, cancelled: cancellationRequested,
        deliveredToConversation, followUp, lastAssistantText, messages,
        outputFinalization, result, safeOutputText,
        reviewCompletion: input.reviewCompletion && ((reviewed, answer, options) =>
          input.reviewCompletion!(reviewed, answer, { ...options, tools: toolSnapshot?.descriptors ?? input.tools })),
      })).catch((error: unknown) => {
        if (isRootAllowanceExhausted(error)) { inputAllowanceDenied = rootInputAllowanceDenied(error); return null }
        return interruptedExit(error)
      })
      if (!completion) return stop('root_allowance')
      if ('exit' in completion) return completion.exit
      spend = meterSpend(allInvocations, cacheReadWeight)
      if (completion.kind === 'cancelled') return finish(null, lastAssistantText, true)
      if (completion.kind === 'continue') {
        await checkpoint()
        continue
      }
      if (completion.kind === 'finish') {
        lastAssistantText = completion.text
        if (completion.text && !completion.incompleteReason) await callbacks.onTextDelta(completion.text)
        const finished = await finish(null, completion.text, false, null, null, completion.incompleteReason)
        return !completion.incompleteReason && result.notificationSummary
          ? { ...finished, notificationSummary: result.notificationSummary }
          : finished
      }

      // Preserve reasoning required by the provider for the following tool-result round.
      messages.push(coverProviderInputComponent(redactMessageContent({
        content: safeOutputText || null,
        ...(result.reasoningText ? { reasoning: result.reasoningText } : {}),
        ...(result.responsesContinuation ? { responsesContinuation: result.responsesContinuation } : {}),
        role: 'assistant',
        toolCalls: result.toolCalls,
      }), 'assistant_output'))
      toolCalls = result.toolCalls
    }

    if (input.reviewDiscovery && !preparedBatchPending) {
      const reviewed = await drainGate.expiry(discovery.assess(toolCalls, toolRecorder.recorded(),
        evidence => input.reviewDiscovery!(messages, evidence))).then(() => null, interruptedExit)
      if (reviewed) return reviewed.exit
      spend = meterSpend(allInvocations, cacheReadWeight)
    }

    // Immediately before dispatch, carrying the batch itself: a worker that
    // dies mid-batch leaves a transcript ending in an assistant tool-call
    // message, which no provider will answer. The successor re-enters this
    // exact batch instead, and every tool that already ran answers from its
    // recorded result.
    markDispatchBoundary(toolCalls)
    await checkpoint()

    const batch = await drainGate.expiry(executeToolBatch({
      callbacks,
      circuitBreaker,
      ...(input.dispatchesInOrder ? { dispatchesInOrder: input.dispatchesInOrder } : {}),
      executeTool: toolRecorder.executeTool,
      ...(input.normalizeToolName ? { normalizeToolName: input.normalizeToolName } : {}),
      ...(toolRecorder.prepareTool ? { prepareTool: toolRecorder.prepareTool } : {}),
      signatureCounts,
      // The same cooperative probe, between the batch's in-order calls too.
      ...(input.checkCancelled ? { stopRequested: cancellationRequested } : {}),
      // A steer waiting defers the queued calls behind it; the next iteration
      // top takes it. Not on a re-entry pass, which takes nothing.
      ...(input.arrivals?.steeringWaiting && !reenteredToolCalls && !outputFinalization.pending
        ? { steeringWaiting: input.arrivals.steeringWaiting } : {}),
      ...(input.checkWorkSettled ? { workSettled: () => input.checkWorkSettled!('effects') } : {}),
      ...(input.runSignal ? { runSignal: input.runSignal } : {}),
      ...(budget.toolIdleLimitMs !== undefined ? { idleLimitMs: budget.toolIdleLimitMs } : {}),
      toolCalls,
      toolTimeoutError: input.toolTimeoutError,
      ...(input.toolTimeoutMsFor ? { toolTimeoutMsFor: input.toolTimeoutMsFor } : {}),
    }))
    totalToolMs += batch.toolMs
    deliveredToConversation ||= batch.deliveredToConversation
    const toolResults = batch.results

    toolCallsUsed += toolResults.length
    appendClosedToolExchange(messages, toolResults, { toolCallReceipts: input.toolCallReceipts === true })
    // A tool admission can suspend an explicit Goal before the next inference.
    // Close every sibling result first, then stop on the typed denial itself.
    if (batch.rootAllowanceExhausted) {
      markDispatchBoundary(null)
      return stop('root_allowance')
    }
    if (batch.pendingApproval) {
      return finish(null, lastAssistantText, false, batch.pendingApproval)
    }
    // Human waits exit now; machine waits first preserve the closed exchange.
    const machineWait = batch.pendingInput
      && ('workerAssignmentId' in batch.pendingInput || 'kelpieJobId' in batch.pendingInput) ? batch.pendingInput : null
    if (batch.pendingInput && !machineWait) {
      return finish(null, lastAssistantText, false, null, batch.pendingInput)
    }
    pendingToolResults = toolResults.map(({ acknowledgeDelivery: _ack, ...rest }) => rest)
    // The batch is closed: every result is in the transcript, so from here a
    // snapshot resumes at the next iteration rather than re-entering this one.
    markDispatchBoundary(null)
    // Context admission commits separately. Preserve this exact closed exchange
    // first, including persisted ToolCall IDs, if admission or its next checkpoint fails.
    await checkpoint()
    if (await input.checkWorkSettled?.()) return finish(null, lastAssistantText, await cancellationRequested())
    if (machineWait) {
      await persistMachineWaitContext(input, messages, checkpoint)
      return finish(null, lastAssistantText, false, null, machineWait)
    }

    if (batch.loopNudge) {
      messages.push(coverProviderInputComponent({
        content: batch.loopNudge,
        role: 'user',
      }, 'loop_instruction'))
    }

    // Cancellation is checked after every completed tool batch.
    if (await cancellationRequested()) return finish(null, lastAssistantText, true)

    // After the same cancellation checks as any batch: a prepared call that
    // is confirmed to have done its job leaves nothing for the model.
    if (preparedBatchPending) {
      preparedBatchPending = false
      if (toolResults.every((result) => result.success)
        && await (input.confirmPrepared?.(toolCalls, toolResults) ?? false)) {
        return { ...await finish(null, ''), preparedCompleted: true }
      }
    }

    if (await pauseRequested()) return paused()
  }
}
