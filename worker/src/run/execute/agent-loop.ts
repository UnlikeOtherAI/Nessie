import { hasInvestigation, revalidateInvestigation } from './investigation-receipts.js'
import { createIsolatedWorkerContextController } from './isolated-worker-context.js'
import { runRootBudgetedTool } from './root-tool-admission.js'
import type { RunExecutionAgentLoopInput } from './agent-loop-contract.js'
import { CONTEXT_VIEW_TOOL, contextViewDescriptor, createRunContextController } from './context-controller.js'
import { retainRunToolEvidence } from './context-tool-evidence.js'
import { BUILTIN_TOOL_DEFINITIONS, TOOL_CATALOG_NAME } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { runAgenticLoop, type LoopResult } from '../agentic-loop.js'
import { reviewDiscovery } from './discovery-review.js'
import { createRunLoopLifecycle } from './run-loop-lifecycle.js'
import { buildContextPlan, inputCapacityTokens } from '../context-window.js'
import { noteInputBound } from './utility-model.js'
import { createRunToolCatalog, launchedExecutorOperationIds, restoreRunCatalog } from '../tool-catalog-adapter.js'
import { createLocalProgramRun, isLocalProgramInspection, localProgramTimingName } from '../local-program-catalog.js'
import { recordMcpGuidePageSources, recordMcpLoadedSources } from '../mcp-disclosure.js'
import { runCatalogAction } from './catalog-tool-call.js'
import { createInlineWorkerExecutor, isInlineWorkerTool } from './inline-workers.js'
import { meterDelegationInlineTool } from '../delegation/inference.js'
import { summarizeToolInput } from '../tool-util.js'
import { buildBrowserActApprovalHook } from '../browser-cloud/act-approval-gate.js'
import { buildScheduleCountApprovalHook } from '../schedule-count-gate.js'
import { effectiveUserIdOfActor, resolveRunTeamId } from '../pa-tools/access.js'
import { composeStructuralGates } from './structural-gates.js'
import { buildSocialCommentApprovalHook } from './social-comment-gate.js'
import { buildEmailSendApprovalHook } from './email-send-gate.js'
import { buildSubscriberEmailApprovalHook } from './subscriber-email-gate.js'
import { buildMailboxSendApprovalHook } from './mailbox-send-gate.js'
import { buildClientsReplyApprovalHook } from './clients-send-gate.js'
import { buildClientsTextApprovalHook } from './clients-text-gate.js'
import { buildClientsServiceApprovalHook, runMaySuspend } from './clients-service-setup.js'
import { buildClientsBatchApprovalHook } from './clients-batch-gate.js'
import { authorizeToolExecution, type ToolAuthorizationDecision } from './tool-authorization.js'
import { buildApprovalSuspensionResult, createBuiltinToolExecutor } from './builtin-runtime-context.js'
import { holdStartupTools, offerConversationMove } from './startup-tools.js'
import { openDesignTurn } from './design-turn.js'
import { researchCanonical, researchMatch } from '../treg-catalog.js'
import { createCatalogDispatch } from './catalog-dispatch.js'
import { gateExplicitGoalDispatch } from './explicit-goal-dispatch.js'
import { ExplicitGoalIntentAdmissionError } from './explicit-goal-intent.js'
import { reviewProposedToolAction } from './auto-review.js'
import { createExecutorToolExecution } from './executor-tool-execution.js'
import { fileServiceFor } from '../file-service.js'
import { createToolImageInference } from './tool-image-inference.js'
import { createToolProgressDescriber } from './tool-progress.js'
import { noteWorkActivity } from '../work-idle.js'
import { createToolEffectLedger, externalDispatchPredicate, rootToolCallRules, toolCallNeedsEffectRecord } from './tool-effect-ledger.js'
import {
  claimPreparedCardCall, isClaimedPreparedCall, preparedLoopInput, recordPreparedCardOutcome,
} from './prepared-card-call.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { persistCurrentRunBasis } from './agent-message.js'
import { PRODUCT_AWARENESS_TOKEN_RESERVE, withProductAwareness } from './product-awareness.js'
import { createProductAccessRefresh } from './product-access-context.js'
import { createSubAgentToolAuthorizer } from './sub-agent-authorization.js'

export const runExecutionAgentLoop = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: RunExecutionAgentLoopInput,
): Promise<LoopResult> => {
  // Run setup may have admitted memory, checkpoint or transcript material after
  // the initial plan record was created. Make that complete basis durable before
  // this loop can write a thought, a tool record, or any model-derived state.
  await persistCurrentRunBasis(deps.prisma, context)
  const workingContext = await createRunContextController(deps, payload, context)
  const refreshProductAccess = createProductAccessRefresh(deps.prisma, context, payload.actorContext, input)
  const allowedBuiltinDefinitions = BUILTIN_TOOL_DEFINITIONS.filter((definition) =>
    input.resolvedToolIds.has(definition.id),
  )
  const catalog = createRunToolCatalog({
    codingSessions: input.executorToolset.t3Tools?.catalog,
    builtins: allowedBuiltinDefinitions,
    mcpToolset: input.mcpToolset,
    executorDescriptors: input.executorToolset.descriptors,
    additionalGuides: input.catalogGuides,
    selectedOperationIds: input.selectedOperationIds,
    capabilityIds: context.workerAssignment ? new Set(context.workerAssignment.capabilityIds) : null,
    hasProcedureIndex: context.hasProcedureIndex || [...(context.promptSections?.values() ?? [])].some(section =>
      (section.memory_procedures ?? 0) > 0),
    model: context.agent.model, contextWindowTokens: context.run.modelContextWindowTokens,
  })
  catalog.addOperations([{ capabilityId: 'working-context', capabilityLabel: 'Working context',
    capabilityBrief: 'Maintain exact assignments, inspect the current working view and retrieve retained evidence.',
    summary: 'Inspect, edit or recover working context',
    descriptor: contextViewDescriptor(workingContext.strategy === 'agent_managed') }])
  const localPrograms = await createLocalProgramRun({ catalog, toolset: input.executorToolset,
    resume: input.resumeState, selectedOperationIds: input.selectedOperationIds, signal: input.runSignal })
  if (input.resumeState) restoreRunCatalog(catalog, input.resumeState)
  const design = await openDesignTurn(deps.prisma, payload, context)
  if (design) deps.pageDrafts?.about(design.pageId)
  const isTicketWork = Boolean(payload.actorContext.actionContext.ticketWorkId)
  const hasTicketTrigger = input.liveRequester && !isTicketWork
    ? await deps.prisma.agentTrigger.count({
        where: { agentId: context.agent.id, type: 'ticket_changed', enabled: true, status: 'active' },
        take: 1,
      }) > 0
    : false
  holdStartupTools(catalog, {
    liveRequester: input.liveRequester,
    first: design?.toolIds,
    ticketWork: isTicketWork,
    hasTicketTrigger,
  })
  // A schema-budget refusal leaves the launched operations loadable.
  // On T3 ticket.work runs, keep legacy `coding_session_*` tools loadable on
  // demand via `tool_catalog` instead of preloading ~10 unused schemas on every
  // turn.
  const hasT3TicketTools = isTicketWork && catalog.hasOperation('dev_thread_read')
  const launched = launchedExecutorOperationIds(catalog, input.executorToolset.descriptors)
    .filter((id) => !(hasT3TicketTools && id.startsWith('coding_session_')))
  if (launched.length) catalog.execute({ action: 'load', operationIds: launched })
  if (input.explicitGoalIntent) {
    // The person's button selected this one existing operation. It does not
    // grant the agent a tool its policy withheld or widen the room for schemas.
    if (!input.resolvedToolIds.has('create_goal') || !catalog.hasOperation('create_goal')
      || !catalog.execute({ action: 'load', operationIds: ['create_goal'] }).success) {
      throw new ExplicitGoalIntentAdmissionError()
    }
  }
  offerConversationMove(catalog, input.liveRequester, input.offerMove)
  const describeTool = createToolProgressDescriber({ catalog, mcpEntries: input.mcpToolset.entries })
  const mcpExposedNames = new Set(input.mcpToolset.entries.map((entry) => entry.exposedName))
  const mcpView = { handledNames: mcpExposedNames, dispatch: input.mcpToolset.dispatch }
  const builtinMetaNames = [TOOL_CATALOG_NAME, CONTEXT_VIEW_TOOL]
  const unregisteredToolNames = new Set([
    ...mcpExposedNames, ...input.executorToolset.handledNames, ...builtinMetaNames,
  ])
  // Executor access is already authorized by its binding and reviewed policy.
  // Private chat context must not impose a second veto on that machine access.
  const externalContentToolNames = mcpExposedNames
  const mainToolDefs = catalog.snapshot().descriptors

  const builtinToolExecutor = createBuiltinToolExecutor({
    devCodingToolset: input.executorToolset,
    inference: input.inference, invocationSink: input.invocationSink,
    resolvedBuiltinToolIds: input.resolvedToolIds,
    context,
    deps,
    payload,
  })
  // A coding-session wait watches for the worker's drain between its reads,
  // keeps its one line in the thought process current instead of adding a
  // line per read. Effort guidance never shortens the observation.
  const executeExecutorTool = createExecutorToolExecution(deps, context, input.executorToolset, {
    // The wait's own update line is its sign of life for the idle limit.
    onProgress: (toolName, line) => {
      noteWorkActivity()
      if (!hasInvestigation(context)) return input.thinkingRecorder.replaceToolLine(toolName, line)
      return Promise.resolve()
    },
    runWindDownAt: undefined,
    ...(input.drainSignal ? { signal: input.drainSignal } : {}),
  })
  const toolImages = createToolImageInference({
    files: fileServiceFor(deps.prisma),
    organizationId: context.channel.organizationId,
    prisma: deps.prisma,
    runId: context.run.id,
  })

  // A catalog search that finds nothing granted lists what the run has, once.
  const catalogMissListed = { value: false }
  const contextPlan = buildContextPlan({
    reservedInstructionTokens: PRODUCT_AWARENESS_TOKEN_RESERVE,
    model: context.agent.model,
    contextWindowTokens: context.run.modelContextWindowTokens,
    outputReserveTokens: context.run.modelMaxOutputTokens,
    toolSchemaTokens: catalog.snapshot().schemaTokens,
  })

  const reviewProposedAction = async (reviewInput: Parameters<typeof reviewProposedToolAction>[1]) => {
    const reviewed = await reviewProposedToolAction(input.inference.runUtility, reviewInput)
    input.invocationSink.push(...reviewed.invocations)
    return reviewed
  }
  const authorizeMainTool = async (
    toolName: string,
    args: Record<string, unknown>,
    toolCallId: string,
    options: {
      consumeApprovalProof?: boolean
      maySuspendForApproval?: boolean
      skipAutoReview?: boolean
    } = {},
  ) => {
    await revalidateInvestigation(deps, payload, context)
    return authorizeToolExecution(
      deps.prisma,
      payload.actorContext,
      context,
      toolName,
      args,
      toolCallId,
      {
        agentKind: context.agent.agentKind,
        allowedToolIds: input.allowedToolIds,
        consumeApprovalProof: options.consumeApprovalProof,
        identityToolIds: input.identityToolIds,
        projectDelegatedToolIds: input.projectDelegatedToolIds,
        projectOperatorToolIds: input.projectOperatorToolIds,
        liveRequester: input.liveRequester,
        executorToolNames: input.executorToolset.handledNames,
        mcpToolNames: mcpExposedNames,
        mcpEntries: input.mcpToolset.entries,
        skipAutoReview: options.skipAutoReview,
        resolvedBuiltinToolIds: input.resolvedToolIds,
        unregisteredToolNames,
        externalContentToolNames,
        // One hook per family, tried in order: each returns null for tools it
        // does not own, so adding a family costs one comparison rather than a
        // second gate the next family could forget to consult.
        structuralGate: composeStructuralGates([
          buildClientsServiceApprovalHook(payload.actorContext), // first: nobody to ask; confinement refused already
          buildSocialCommentApprovalHook(deps.prisma, context, {
            actorContext: payload.actorContext,
            requesterUserId: effectiveUserIdOfActor(payload.actorContext),
          }),
          buildEmailSendApprovalHook(deps.prisma, context, payload.interactive === true,
            { actorContext: payload.actorContext, uoaAssuranceResolver: deps.uoaAssuranceResolver }),
          buildSubscriberEmailApprovalHook(deps.prisma, context, deps.humanAuthorityAdmission,
            { actorContext: payload.actorContext, uoaAssuranceResolver: deps.uoaAssuranceResolver }),
          buildBrowserActApprovalHook(deps.prisma, context),
          buildMailboxSendApprovalHook(
            deps.prisma,
            context,
            effectiveUserIdOfActor(payload.actorContext),
            payload.actorContext,
          ),
          buildClientsReplyApprovalHook(deps.prisma, context, {
            purpose: payload.actorContext.actionContext.purpose,
            requesterUserId: effectiveUserIdOfActor(payload.actorContext),
          }, { humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver }),
          buildClientsTextApprovalHook(deps.prisma, context, {
            requesterUserId: effectiveUserIdOfActor(payload.actorContext),
            teamId: resolveRunTeamId({ channel: context.channel, actorContext: payload.actorContext }),
          }),
          buildClientsBatchApprovalHook(),
          buildScheduleCountApprovalHook(deps.prisma, context, payload.actorContext),
        ]),
        maySuspendForApproval: options.maySuspendForApproval
          ?? runMaySuspend(payload.actorContext, input.isHandoffTurn),
        // The send-boundary judge. Inference the run paid for, so its
        // invocations count in the run's totals like compaction's do.
        runUtility: async (prompt: string) => {
          const result = await input.inference.runUtility(
            [{ content: prompt, role: 'user' }],
            [],
          )
          input.invocationSink.push(...result.invocations)
          return result.outputText
        },
        parentAgentId: context.agent.parentAgentId,
        resumeState: {
          actorContext: payload.actorContext,
          interactive: payload.interactive === true,
          messageId: payload.messageId,
        },
        toolPolicy: input.toolPolicy,
      },
      { deepWaterHandoffGuard: input.deepWaterHandoffGuard, reviewProposedAction },
    )
  }

  const authorizeSubAgentTool = createSubAgentToolAuthorizer(
    deps.prisma, payload.actorContext, context, input, builtinMetaNames, reviewProposedAction,
  )

  const executeInlineWorker = createInlineWorkerExecutor({
    agent: context.agent,
    conversation: context.channel,
    refreshProductAccess,
    createWorkerContext: workerKey => createIsolatedWorkerContextController(deps, payload, context, {
      workerKey, inference: input.inference }),
    model: context.agent.model,
    contextWindowTokens: context.run.modelContextWindowTokens,
    outputReserveTokens: context.run.modelMaxOutputTokens,
    authorize: authorizeSubAgentTool,
    builtin: builtinToolExecutor,
    channelId: context.channel.id,
    definitions: allowedBuiltinDefinitions,
    inference: input.inference,
    executorToolset: input.executorToolset,
    executeExecutorTool,
    invocationSink: input.invocationSink,
    mcpToolset: input.mcpToolset,
    selectedOperationIds: input.selectedOperationIds,
    recordMcpGuidePage: (output) => recordMcpGuidePageSources(deps.prisma,
      context.consumedSources, input.mcpToolset.entries, output, context.channel),
    recordMcpLoadedSources: (operationIds) => recordMcpLoadedSources(deps.prisma,
      context.consumedSources, input.mcpToolset.entries, operationIds, context.channel),
    // A sub-agent's calls read in the thought process as the main loop's do.
    onToolStep: (name, args) => hasInvestigation(context)
      ? input.thinkingRecorder.appendToolLine('tool') : input.thinkingRecorder.appendToolLine(name, undefined,
      name === 'system_tool_feedback' ? 'Report system procedure feedback' : describeTool(name, args)),
    // The main loop's rule: a failed builtin with no outside effect spent known usage.
    wrapToolCall: (name, _args, work, activeMs, leavesNessie) => meterDelegationInlineTool(deps.prisma, {
      agentId: context.agent.id, runId: context.run.id, name, inputSummary: 'Inline worker tool', activeMs,
      knownUsageOnFailure: !toolCallNeedsEffectRecord(name, () => leavesNessie !== false),
    }, work),
  })

  // A call that leaves Nessie: an MCP server's tool, a connector, a computer's program.
  const isExternalDispatch = (name: string): boolean => localPrograms.calls.has(name) || !!researchMatch(catalog, name)
    || externalDispatchPredicate({ executorToolset: input.executorToolset, mcpView })(name)

  const executeAuthorizedTool = async (
    toolName: string,
    args: Record<string, unknown>,
    toolCallId: string,
    authorization: Extract<ToolAuthorizationDecision, { decision: 'allow' }>,
    signal?: AbortSignal,
  ) => {
    return runRootBudgetedTool(deps.prisma, {
      rootRunId: context.run.goalBudgetRootRunId ?? context.run.delegationRootRunId ?? context.run.id,
      runId: context.run.id, toolCallId, toolName, child: Boolean(context.run.delegationRootRunId), signal,
      activeMs: input.executorToolset.timeoutMsFor(
        localProgramTimingName(toolName, args, localPrograms.calls)),
      orchestration: isInlineWorkerTool(toolName),
      ...rootToolCallRules(normalizeToolName(toolName), isExternalDispatch),
    }, async (boundedSignal, expiresBy) => {
      boundedSignal.throwIfAborted()
      await revalidateInvestigation(deps, payload, context)
    if (toolName === CONTEXT_VIEW_TOOL) return { inputSummary: summarizeToolInput(args),
      ...await workingContext.execute(args, toolCallId, boundedSignal) }
    if (toolName === TOOL_CATALOG_NAME) {
      if (isLocalProgramInspection(args)) {
        const source = localPrograms.sourceFor(args)
        if (typeof source === 'string') return { inputSummary: summarizeToolInput(args),
          output: source, success: false }
        const nested = { server: source.server, ...(source.executorId ? { executorId: source.executorId } : {}) }
        const checked = await authorizeMainTool('executor_mcp_tools', nested, toolCallId)
        if (checked.decision === 'deny') return checked.result
        if (checked.decision === 'suspend') return buildApprovalSuspensionResult(args, checked)
        const result = await localPrograms.inspect(source, toolCallId,
          typeof args.cursor === 'number' ? args.cursor : 0, args.query, boundedSignal)
        return { inputSummary: summarizeToolInput(args), ...result }
      }
      return runCatalogAction({ prisma: deps.prisma, context, catalog, mcpEntries: input.mcpToolset.entries,
        catalogGuideSourceUserId: input.catalogGuideSourceUserId, args, missListed: catalogMissListed })
    }
    if (toolName === 'react') {
      input.onReacted?.()
    }
    const inlineResult = await executeInlineWorker(toolName, args, boundedSignal, toolCallId)
    if (inlineResult) return inlineResult
    if (mcpExposedNames.has(toolName)) {
      return input.mcpToolset.dispatch(toolName, args, toolCallId, boundedSignal,
        authorization.approvedAdvertisingWrite)
    }
    if (localPrograms.calls.has(toolName)) {
      const call = localPrograms.calls.get(toolName)!
      return executeExecutorTool('executor_mcp_call', {
        server: call.server, tool: call.tool, arguments: args,
        ...(call.executorId ? { executorId: call.executorId } : {}),
      }, toolCallId, authorization.toolActorContext, boundedSignal, expiresBy)
    }
    if (input.executorToolset.handledNames.has(toolName)) {
      return executeExecutorTool(toolName, args, toolCallId, authorization.toolActorContext, boundedSignal, expiresBy)
    }
    return builtinToolExecutor.executeAuthorized(toolName, args, toolCallId, authorization,
      { signal: boundedSignal, expiresBy, researchCatalog: catalog,
        researchPrepared: isClaimedPreparedCall(prepared, toolName, args, toolCallId) })
    })
  }
  // Meta's tool protocol is namespaced and its models call `default.<tool>` for
  // a tool offered as `<tool>`. Drop prefixes only for names offered in this run.
  const isOfferedToolName = (name: string): boolean =>
    name === TOOL_CATALOG_NAME
    || name === CONTEXT_VIEW_TOOL
    || name === 'react'
    || name === 'delegate'
    || input.resolvedToolIds.has(name)
    || mcpExposedNames.has(name)
    || input.executorToolset.handledNames.has(name)
    || localPrograms.calls.has(name) || !!researchMatch(catalog, name)
  const normalizeToolName = (name: string): string => {
    if (isOfferedToolName(name)) return name
    const separator = name.indexOf('.')
    if (separator <= 0) return name
    const bare = name.slice(separator + 1)
    return isOfferedToolName(bare) ? bare : name
  }
  // A resumed pending card call keeps its durable claim even when the loop
  // does not inject a second prepared batch.
  const prepared = await claimPreparedCardCall(deps.prisma, payload, context) ?? design?.read ?? null
  const mainDispatch = createCatalogDispatch({ authorize: authorizeMainTool, catalog,
    canonical: (name, args) => researchCanonical(catalog, name, args) ?? localPrograms.canonical(name, args),
    dispatchArgs: localPrograms.dispatchArgs,
    executeAuthorized: executeAuthorizedTool, normalizeToolName,
    isPreparedCall: (name, args, callId) => isClaimedPreparedCall(prepared, name, args, callId),
  })

  // Durable tool idempotency (invariant 4 / plan 3.2): a side-effecting call is
  // claimed in Postgres before it runs. Wrapped BELOW the loop's own recorder,
  // which stays the fast path — the precedence, and why every external dispatch
  // is claimed, are in `tool-effect-ledger.ts`.
  //
  // The predicate is built over the same external identities dispatch uses.
  // Catalog activation changes visibility, not the effectful tool identity.
  // `builtinMetaNames` is left out because the gateway only rewrites the
  // run's own view of its tool list. The claim is
  // decided on the name dispatch resolves, so `default.<tool>` is claimed too.
  const dispatch = input.explicitGoalIntent
    ? gateExplicitGoalDispatch(deps.prisma, context.run.id, mainDispatch, normalizeToolName)
    : mainDispatch
  const effects = createToolEffectLedger(deps.prisma, {
    isExternalDispatch,
    normalizeToolName,
    runId: context.run.id,
  }, dispatch)

  const recoveredMessages = input.recoverDurableView ? await workingContext.restore() : null
  // An earlier execution's transcript, whose trigger words were never recorded (`trigger-words.ts`).
  if (recoveredMessages) context.triggerContentDigest = null
  const retainedEffects = retainRunToolEvidence(deps, context, effects, workingContext.workLog)
  // A pressed card button's prepared call runs before the model is asked anything.
  const loopResult = await runAgenticLoop({
    ...preparedLoopInput(prepared, input.inference.decide),
    budget: input.budget,
    cacheReadWeight: input.cacheReadWeight,
    ...(input.drainSignal ? { drainSignal: input.drainSignal } : {}),
    ...(input.runSignal ? { runSignal: input.runSignal } : {}),
    ...(input.resumeState ? { resume: input.resumeState } : {}),
    assertRunHeld: input.assertRunHeld,
    ...(input.windDownInstruction
      ? {
        windDownInstruction: input.windDownInstruction,
      }
      : {}),
    ...(input.resumeInstruction ? { resumeInstruction: input.resumeInstruction } : {}),
    contextPlan,
    contextController: { prepare: workingContext.prepare, captureTerminal: workingContext.captureTerminal,
      workLog: workingContext.workLog,
      maintain: (messages, targetTokens) =>
      workingContext.maintain(messages, targetTokens, async prompt => {
        const result = await input.inference.runUtility([{ role: 'user', content: prompt }], [])
        input.invocationSink.push(...result.invocations)
        return result.outputText
      }, async messages => {
        const result = await input.inference.runMain(messages, [], { stream: false })
        input.invocationSink.push(...result.invocations)
        return result.outputText
      }, noteInputBound(input.inference.utilityContextWindowTokens)) },
    contextPlanForTools: (schemaTokens) => buildContextPlan({
      reservedInstructionTokens: PRODUCT_AWARENESS_TOKEN_RESERVE,
      model: context.agent.model, toolSchemaTokens: schemaTokens,
      contextWindowTokens: context.run.modelContextWindowTokens,
      outputReserveTokens: context.run.modelMaxOutputTokens,
    }),
    getToolSnapshot: () => catalog.snapshot(),
    getLocalProgramSources: () => [...localPrograms.sources],
    ...createRunLoopLifecycle(deps, payload, context, {
      crashCheckpoint: input.crashCheckpoint, describeTool, inference: input.inference,
      conversation: input.conversation, invocationSink: input.invocationSink,
      steeringRequesterUserId: input.steeringRequesterUserId,
      thinkingRecorder: input.thinkingRecorder, normalizeToolName,
    }),
    reviewDiscovery: (messages, evidence) => reviewDiscovery({
      inference: input.inference, initialMessages: input.initialMessages, messages, evidence,
      invocationSink: input.invocationSink, ...(input.runSignal ? { signal: input.runSignal } : {}),
    }),
    executeTool: retainedEffects.executeTool,
    toolCallReceipts: context.workerAssignment !== undefined,
    initialMessages: recoveredMessages ?? input.initialMessages,
    invocationSink: input.invocationSink,
    ...(retainedEffects.prepareTool ? { prepareTool: retainedEffects.prepareTool } : {}),
    // The run's tool images are read in only here, per call, from references.
    runInference: async (messages, _captured, options, snapshot) => {
      const active = snapshot ?? catalog.snapshot()
      // The real window less the answer room; an estimate past it condenses and retries like an overflow.
      await workingContext.assertCapacity(inputCapacityTokens(contextPlan) - PRODUCT_AWARENESS_TOKEN_RESERVE,
        options?.noTools ? 0 : active.schemaTokens)
      const access = await refreshProductAccess({ agent: context.agent, conversation: context.channel,
        catalog, mcpToolset: input.mcpToolset, executorToolset: input.executorToolset,
        selectedOperationIds: input.selectedOperationIds })
      return toolImages.infer((prepareMessages) => input.inference.runMain(
        withProductAwareness(messages, access),
        options?.noTools ? [] : (snapshot ?? catalog.snapshot()).descriptors,
        { prepareMessages,
          notificationSummary: payload.interactive === true && input.liveRequester && !input.isHandoffTurn,
          ...(context.run.triggerId && payload.interactive !== true ? { stream: false } : {}) },
      ))
    },
    // Executor tools go in call order, on their command TTL plus a margin, and
    // a timeout is the TTL's own fatal unknown outcome, never a retriable one.
    dispatchesInOrder: (name, args) => input.executorToolset.handledNames.has(
      localProgramTimingName(normalizeToolName(name), args, localPrograms.calls)),
    // Breaker and loop counts go under the offered name, so `default.executor_mcp_call`
    // is keyed by its program and tool like the bare name is.
    normalizeToolName,
    toolTimeoutError: (name, toolCallId, args) => input.executorToolset.timeoutErrorFor(
      localProgramTimingName(normalizeToolName(name), args, localPrograms.calls), toolCallId)
      ?? input.mcpToolset.timeoutErrorFor(normalizeToolName(name)),
    toolTimeoutMsFor: (name, args) => input.executorToolset.timeoutMsFor(
        localProgramTimingName(normalizeToolName(name), args, localPrograms.calls)),
    tools: mainToolDefs,
  })

  if (prepared) await recordPreparedCardOutcome(deps.prisma, prepared, { ...loopResult, runId: context.run.id })
  // Main-loop, delegate and compaction invocations were all accumulated into
  // the shared sink, which backs loopResult.invocations — nothing to append.
  return loopResult
}
