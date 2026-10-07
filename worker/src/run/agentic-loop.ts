import type {
  InvocationRecord,
  ProviderMessage,
  ProviderToolCall,
} from '@nessie/runtime'
import { redactDetectedSecrets } from '@nessie/schemas'
import { resolveLoopCompletion } from './loop-completion.js'
import { redactMessageContent } from './message-redaction.js'
import {
  createDrainGate,
  createToolExecutionRecorder,
  restoreCompactionGovernor,
  type DrainGate,
  type LoopResumeState,
} from './loop-resume.js'
import { createRetryBudget } from './error-classification.js'
import { callInferenceWithRetry } from './inference-retry.js'
import {
  estimateMessagesTokens,
  estimateToolSchemaTokens,
  trimConversationToFit,
} from './context-management.js'
import { resolveOutputAdmission } from './output-admission.js'
import {
  DEFAULT_CACHE_READ_WEIGHT,
  meterSpend,
  shouldWindDown,
  stopAfterInference,
  stopAfterToolBatch,
  stopBeforeInference,
  stopBeforeIteration,
  type BudgetExhaustionReason,
  type SpendTotals,
} from './loop-budget.js'
import {
  buildContextPlan,
  createCompactionGovernor,
  MAX_COMPACTIONS_PER_RUN,
} from './context-window.js'
import { ToolCircuitBreaker } from './circuit-breaker.js'
import { buildToolImagesMessage } from './tool-images.js'
import { truncateToolResult } from './tool-util.js'
import { restoreLoopCounts } from './tool-loop-detection.js'
import {
  executeToolBatch,
  type ExecutedToolResult,
  type AgentCardSuspension,
  type ToolApprovalSuspension,
} from './tool-batch.js'
import { type AgenticLoopInput, type LoopResult } from './agentic-loop-types.js'
import { normalizeLegacyCompactionNotes } from './context-compaction.js'
import {
  coverCompactedProviderInput,
  coverProviderInputComponent,
  deriveProviderInputComponent,
} from './execute/provenanced-provider-input.js'
import {
  restoreOutputFinalizationState,
} from './output-finalization.js'

export {
  EMPTY_OUTPUT_FINALIZATION_INSTRUCTION,
  EMPTY_OUTPUT_TERMINAL_MESSAGE,
  OUTPUT_LENGTH_FINALIZATION_INSTRUCTION,
  OUTPUT_LENGTH_UNFINISHED_WORK_INSTRUCTION,
} from './output-finalization.js'

export type { BudgetExhaustionReason, BudgetLimits } from './loop-budget.js'

export type { LoopCallbacks, LoopResult } from './agentic-loop-types.js'

export const runAgenticLoop = async (input: AgenticLoopInput): Promise<LoopResult> => {
  const { budget, callbacks, executeTool, initialMessages, prepareTool } = input
  const cacheReadWeight = input.cacheReadWeight ?? DEFAULT_CACHE_READ_WEIGHT
  const resume = input.resume ?? null
  const messages: ProviderMessage[] = normalizeLegacyCompactionNotes(
    resume?.messages ?? initialMessages,
  ).map((message) => {
    const redacted = redactMessageContent(message)
    return resume
      ? coverProviderInputComponent(redacted, 'admitted_checkpoint')
      : deriveProviderInputComponent(message, redacted, 'secret_redaction')
  })
  const allInvocations: InvocationRecord[] = input.invocationSink ?? []
  if (resume) allInvocations.push(...resume.invocations)
  // Counts checkpointed under the old loop rule are dropped here.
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
  const followUp = { attempts: resume?.followUpAttempts ?? 0 }
  let toolCallsUsed = resume?.toolCallsUsed ?? 0
  let pendingToolResults: ExecutedToolResult[] | null = null
  let totalToolMs = resume?.toolMs ?? 0
  let spend: SpendTotals = meterSpend(allInvocations, cacheReadWeight)
  let woundDown = resume?.woundDown ?? false
  // Whether a tool has already put this turn into the conversation — today only
  // `card_post`. It excuses an empty final answer from the empty-output
  // recovery. Deliberately not checkpointed: a resumed run simply falls back to
  // asking the model for a closing sentence, which is the older behaviour.
  let deliveredToConversation = false
  // The batch that was dispatching when the previous executor died. Its
  // assistant message is already in `messages`, so re-entering it is the only
  // way back into the transcript that does not re-bill the inference that
  // produced it.
  let resumedToolCalls: ProviderToolCall[] | null = resume?.pendingToolCalls ?? null
  // A pressed card button's prepared call enters exactly like that batch: its
  // assistant turn is the one the agent wrote when it posted the card, and it
  // runs before any inference. When every call succeeds the model is never
  // asked; anything else continues into the ordinary loop with the results.
  let preparedBatchPending = false
  if (!resume && input.preparedToolCalls?.length) {
    messages.push(coverProviderInputComponent(
      { content: null, role: 'assistant', toolCalls: input.preparedToolCalls },
      'prepared_action',
    ))
    resumedToolCalls = input.preparedToolCalls
    preparedBatchPending = true
  }
  // Mirror the governor state into checkpoints so a reclaimed run keeps both
  // the attempt ceiling and the two-iteration cooldown.
  let compactionAttempts = resume?.compactionAttempts ?? 0
  let compactionLastIteration: number | null = resume?.compactionLastIteration ?? null
  let budgetRecoveryAttempted = resume?.budgetRecoveryAttempted ?? false
  // New checkpoints retain legacy markers during a rolling worker deploy.
  const outputFinalization = restoreOutputFinalizationState(resume ?? {})
  // The most recent assistant text seen. On a budget-cap stop this is the run's
  // partial answer: the caller surfaces it (with a "stopped at the limit"
  // notice) instead of posting nothing, so a capped run is never silent.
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
    followUpAttempts: followUp.attempts,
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
    executeTool,
    onRecorded: () => checkpoint(),
    ...(prepareTool ? { prepareTool } : {}),
    ...(resume?.toolResults ? { restored: resume.toolResults } : {}),
  })

  // Single construction point for every exit path, so the running totals
  // (including per-stage timing) are captured identically whether the loop
  // completes naturally, trips a budget cap, or is cancelled.
  const finish = (
    exhaustedBudget: BudgetExhaustionReason | null,
    finalText: string = lastAssistantText,
    cancelled = false,
    pendingApproval: ToolApprovalSuspension | null = null,
    pendingInput: AgentCardSuspension | null = null,
    incompleteReason: LoopResult['incompleteReason'] = null,
  ): LoopResult => ({
    cacheReadTokens: spend.cacheReadTokens,
    cancelled,
    effectiveTokensUsed: spend.effectiveTokensUsed,
    exhaustedBudget,
    incompleteReason,
    finalText,
    invocations: allInvocations,
    iterations,
    messages,
    pendingApproval,
    pendingInput,
    toolCallsUsed,
    toolMs: totalToolMs,
    totalCostCents: spend.totalCostCents,
    totalTokensUsed: spend.totalTokensUsed,
    wallclockMs: elapsed(),
    woundDown,
  })

  // A cooperative-cancel probe. Between iterations and after each tool batch the
  // loop asks whether a cancel was requested; if so it stops with any partial
  // answer already captured in `lastAssistantText`.
  const cancellationRequested = async (): Promise<boolean> =>
    input.checkCancelled ? input.checkCancelled() : false
  // Pause is read where cancel is, after it, so a cancel requested as well
  // wins. The caller turns the exit into a checkpointed handover (`run-stop.ts`).
  const pauseRequested = async (): Promise<boolean> =>
    input.checkPaused ? input.checkPaused() : false
  const paused = (): LoopResult => ({ ...finish(null), paused: true })

  const stop = async (reason: BudgetExhaustionReason): Promise<LoopResult> => {
    await callbacks.onBudgetExhausted(reason)
    return finish(reason)
  }

  // Fold the elder transcript into a rolling work-state note. Safe here and
  // only here: the previous tool batch has fully settled, so no group is open.
  // A failed or unavailable compaction degrades to emergency truncation rather
  // than letting the transcript grow into a provider overflow.
  const maintainContext = async (
    iteration: number,
    force = false,
    targetTokens = contextPlan.targetTokens,
  ): Promise<void> => {
    // The plan's thresholds already exclude the tool schemas, so only the
    // transcript is measured against them.
    const transcriptTokens = estimateMessagesTokens(messages)
    if (!force && !compactionGovernor.shouldAttempt({
      iteration, transcriptTokens, triggerTokens: contextPlan.triggerTokens,
    })) return
    if (force && compactionAttempts >= MAX_COMPACTIONS_PER_RUN) return
    compactionGovernor.recordAttempt(iteration)
    compactionAttempts += 1
    compactionLastIteration = iteration
    // Persist before utility work so a crash cannot repeat recovery spending.
    await checkpoint()
    if (input.contextController) {
      const rebuilt = await input.contextController.maintain(messages, targetTokens)
      messages.splice(0, messages.length, ...rebuilt)
      await checkpoint()
      return
    }
    const compacted = input.compactContext
      ? await input
        .compactContext({ messages, targetTokens })
        .catch(() => null)
      : null
    const rebuilt = compacted ?? trimConversationToFit(messages, targetTokens)
    const source = [...messages]
    messages.length = 0
    messages.push(...coverCompactedProviderInput(source, rebuilt))
  }

  while (true) {
    // Drain before cancel: a stopping worker has already written this run's
    // checkpoint and has seconds, not minutes, to hand it over.
    drainGate.assert()
    if (await cancellationRequested()) {
      return finish(null, lastAssistantText, true)
    }

    // The batch the previous executor was dispatching when it died, claimed
    // once. Re-entering it must not push anything between the assistant
    // message that requested those calls and their results, so the wind-down
    // injection below is skipped on that pass.
    const reenteredToolCalls = resumedToolCalls
    resumedToolCalls = null
    // A pause keeps the run's place, so it waits for a re-entered batch to be
    // answered first: that batch's calls are already in the transcript.
    if (!reenteredToolCalls && await pauseRequested()) return paused()

    // Wind-down first, stop second: on the iteration where the 80% band is
    // entered the harder 90% boundary has not tripped yet, so the model gets
    // the remaining slice to finish and hand over on its own terms.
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

    const preIterationStop = stopBeforeIteration(budget, { elapsedMs: elapsed(), iterations })
    if (preIterationStop) return stop(preIterationStop)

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
      await maintainContext(iterations)
      // Utility compaction is metered inference. Even a failed compaction call
      // may have usage in the shared sink, so re-check every budget dimension
      // before allowing the main model call.
      spend = meterSpend(allInvocations, cacheReadWeight)
      const postCompactionSpendStop = stopAfterInference(budget, spend)
      if (postCompactionSpendStop) return stop(postCompactionSpendStop)
      const postCompactionTimeStop = stopBeforeIteration(budget, {
        elapsedMs: elapsed(),
        // This is an elapsed-time probe only: this iteration has already
        // claimed its countable slot.
        iterations: 0,
      })
      if (postCompactionTimeStop) return stop(postCompactionTimeStop)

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
        await maintainContext(
          iterations,
          true,
          currentAdmission.compactionTargetTokens ?? contextPlan.targetTokens,
        )
        // Re-admit the utility spend and rebuilt note before the main call.
        spend = meterSpend(allInvocations, cacheReadWeight)
        await checkpoint()
        const forcedCompactionSpendStop = stopAfterInference(budget, spend)
        if (forcedCompactionSpendStop) return stop(forcedCompactionSpendStop)
        const forcedCompactionTimeStop = stopBeforeIteration(budget, {
          elapsedMs: elapsed(),
          iterations: 0,
        })
        if (forcedCompactionTimeStop) return stop(forcedCompactionTimeStop)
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
      const preInferenceStop = stopBeforeInference(budget, {
        effectiveTokensUsed: spend.effectiveTokensUsed,
        projectedCallTokens: currentAdmission.projectedInputTokens,
        projectedOutputTokens: currentAdmission.requestedOutputTokens,
      })
      if (preInferenceStop) return stop(preInferenceStop)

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
      ))
      allInvocations.push(...result.invocations)
      spend = meterSpend(allInvocations, cacheReadWeight)
      const safeOutputText = redactDetectedSecrets(result.outputText)
      if (safeOutputText) {
        lastAssistantText = safeOutputText
      }

      const spendStop = stopAfterInference(budget, spend)
      if (spendStop) return stop(spendStop)

      const completion = await drainGate.expiry(resolveLoopCompletion({
        allInvocations, budget, cacheReadWeight, cancelled: cancellationRequested,
        deliveredToConversation, elapsed, followUp, lastAssistantText, messages,
        outputFinalization, result, safeOutputText, woundDown,
        projectedInputTokens: currentAdmission.projectedInputTokens,
        requestedOutputTokens: currentAdmission.requestedOutputTokens,
        reviewCompletion: input.reviewCompletion,
      }))
      spend = meterSpend(allInvocations, cacheReadWeight)
      if (completion.kind === 'budget') return stop(completion.reason)
      if (completion.kind === 'cancelled') return finish(null, lastAssistantText, true)
      if (completion.kind === 'continue') {
        await checkpoint()
        continue
      }
      if (completion.kind === 'finish') {
        lastAssistantText = completion.text
        if (completion.text && !completion.incompleteReason) await callbacks.onTextDelta(completion.text)
        return finish(null, completion.text, false, null, null, completion.incompleteReason)
      }

      // The turn's reasoning travels with it: DeepSeek refuses the tool-result
      // round (HTTP 400) unless every assistant turn's `reasoning_content` is
      // passed back, and the connector drops it for dialects with no such field.
      messages.push(coverProviderInputComponent(redactMessageContent({
        content: safeOutputText || null,
        ...(result.reasoningText ? { reasoning: result.reasoningText } : {}),
        role: 'assistant',
        toolCalls: result.toolCalls,
      }), 'assistant_output'))
      toolCalls = result.toolCalls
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
      toolCalls,
      toolTimeoutError: input.toolTimeoutError,
      toolTimeoutMsFor: (toolName) => input.toolTimeoutMsFor?.(toolName) ?? budget.toolTimeoutMs,
    }))
    totalToolMs += batch.toolMs
    deliveredToConversation ||= batch.deliveredToConversation
    const toolResults = batch.results

    toolCallsUsed += toolResults.length
    if (batch.pendingApproval) {
      return finish(null, lastAssistantText, false, batch.pendingApproval)
    }
    // The card is posted and the person owes an answer; nothing further in this
    // generation can usefully run, so the loop exits and the run parks.
    const workerWait = batch.pendingInput && 'workerAssignmentId' in batch.pendingInput ? batch.pendingInput : null
    if (batch.pendingInput && !workerWait) {
      return finish(null, lastAssistantText, false, null, batch.pendingInput)
    }
    pendingToolResults = toolResults.map(({ acknowledgeDelivery: _ack, ...rest }) => rest)

    for (const tr of toolResults) {
      // Single truncation chokepoint: every tool result — builtin, MCP, and
      // `delegate` sub-agent output — is capped here before it enters context.
      // Builtins pre-truncate in `tools.ts` (idempotent: the marker is
      // detected and not re-applied); MCP and delegate results have no other
      // cap, so this is what bounds them (audit F1).
      messages.push(coverProviderInputComponent({
        content: truncateToolResult(tr.output) + (tr.evidenceRef ? `\n[Retained evidence: ${tr.evidenceRef}]` : ''),
        role: 'tool',
        toolCallId: tr.toolCallId!,
      }, 'tool_result'))
      tr.acknowledgeDelivery?.()
    }
    // The batch's pictures, as references, in the one turn a provider takes
    // them on. Its bytes are read in only when a provider input is built.
    const toolImages = buildToolImagesMessage(toolResults)
    if (toolImages) messages.push(coverProviderInputComponent(toolImages, 'tool_images'))
    // The batch is closed: every result is in the transcript, so from here a
    // snapshot resumes at the next iteration rather than re-entering this one.
    markDispatchBoundary(null)
    if (workerWait) {
      // A parent expands this exact assignment through the canonical resume path.
      // Preserve the completed report exchange, so resumption never reruns it.
      if (input.contextController) {
        const prepared = await input.contextController.prepare(messages)
        messages.splice(0, messages.length, ...prepared)
      }
      await checkpoint()
      return finish(null, lastAssistantText, false, null, workerWait)
    }

    if (batch.loopNudge) {
      messages.push(coverProviderInputComponent({
        content: batch.loopNudge,
        role: 'user',
      }, 'loop_instruction'))
    }

    const batchStop = stopAfterToolBatch(budget, { elapsedMs: elapsed(), toolCallsUsed })
    if (batchStop === 'tool_calls') return stop(batchStop)

    // Cooperative cancel between tool-call batches: the just-completed tools have
    // been recorded and their results incorporated, so stopping here is clean.
    if (await cancellationRequested()) {
      return finish(null, lastAssistantText, true)
    }

    if (batchStop) return stop(batchStop)

    // After the same stop and cancel checks as any batch: a prepared call that
    // is confirmed to have done its job leaves nothing for the model.
    if (preparedBatchPending) {
      preparedBatchPending = false
      if (toolResults.every((result) => result.success)
        && await (input.confirmPrepared?.(toolCalls, toolResults) ?? false)) {
        return { ...finish(null, ''), preparedCompleted: true }
      }
    }

    if (await pauseRequested()) return paused()
    // What the person sent while the batch ran joins here, beside the loop's
    // own user-role turns, once every stop above has passed — a run about to
    // end takes nothing it would not answer. Never on a re-entry pass, whose
    // batch was answered from its record, nor once the run is winding down or
    // owes its no-tools finalisation: the message then waits for a run of its
    // own, with a budget of its own.
    if (!reenteredToolCalls && !woundDown && !outputFinalization.pending && input.deliverSteering) {
      messages.push(...await drainGate.expiry(input.deliverSteering(
        (turns) => ({ ...snapshot(), messages: [...messages, ...turns] }))))
    }
  }
}
