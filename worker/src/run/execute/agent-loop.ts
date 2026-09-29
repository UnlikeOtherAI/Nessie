import {
  BUILTIN_TOOL_DEFINITIONS,
  TOOL_CATALOG_NAME,
  type CatalogGuide,
  type InvocationRecord,
  type ProviderMessage,
} from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { runAgenticLoop, type BudgetLimits, type LoopResult } from '../agentic-loop.js'
import { createRunLoopLifecycle } from './run-loop-lifecycle.js'
import { WIND_DOWN_FRACTION } from '../loop-budget.js'
import type { LoopResumeState } from '../loop-resume.js'
import type { CrashCheckpointWriter } from './crash-checkpoint.js'
import { buildContextPlan } from '../context-window.js'
import { createRunToolCatalog, restoreRunCatalog } from '../tool-catalog-adapter.js'
import { createLocalProgramRun } from '../local-program-catalog.js'
import { isConnectorGuidePage, recordMcpGuidePageSources, recordMcpLoadedSources } from '../mcp-disclosure.js'
import { createInlineWorkerExecutor, inlineWorkerTimeoutMs } from './inline-workers.js'
import { meterDelegationInlineTool } from '../delegation/inference.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import { createDelegateGate } from '../run-budget.js'
import type { McpToolset } from '../mcp-toolset.js'
import type { DeepWaterHandoffGuard } from '../deepwater-handoff-guard.js'
import { summarizeToolInput } from '../tool-util.js'
import { buildBrowserActApprovalHook } from '../browser-cloud/act-approval-gate.js'
import { effectiveUserIdOfActor } from '../pa-tools/access.js'
import { composeStructuralGates } from './structural-gates.js'
import { buildSocialCommentApprovalHook } from './social-comment-gate.js'
import { buildEmailSendApprovalHook } from './email-send-gate.js'
import { buildMailboxSendApprovalHook } from './mailbox-send-gate.js'
import { buildClientsReplyApprovalHook } from './clients-send-gate.js'
import { authorizeToolExecution, type ToolAuthorizationDecision } from './tool-authorization.js'
import { buildApprovalSuspensionResult, createBuiltinToolExecutor } from './builtin-runtime-context.js'
import { createCatalogDispatch } from './catalog-dispatch.js'
import { reviewProposedToolAction } from './auto-review.js'
import { createExecutorToolExecution } from './executor-tool-execution.js'
import { fileServiceFor } from '../file-service.js'
import { createToolImageInference } from './tool-image-inference.js'
import type { RunInference } from './run-inference.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import { createToolProgressDescriber } from './tool-progress.js'
import { createToolEffectLedger, externalDispatchPredicate } from './tool-effect-ledger.js'
import {
  claimPreparedCardCall, isClaimedPreparedCall, preparedLoopInput, recordPreparedCardOutcome,
} from './prepared-card-call.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { persistCurrentRunBasis } from './agent-message.js'
import type { RunPreparationHandle, RunToolSetOutcome } from './run-preparation.js'

export const runExecutionAgentLoop = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    allowedToolIds: Set<string>
    budget: BudgetLimits
    // Fraction of the input price a cache read costs on this run's model
    // (resolved once per run in run-job). Cache reads are metered at this
    // weight against the token budget instead of at full input price.
    cacheReadWeight: number
    // Mid-run org-`Budget` probe (throttled by its factory in budget-gate.ts).
    checkBudgetBlocked: () => Promise<boolean>
    /**
     * Where the loop's working state goes at every safe boundary, so a run
     * whose worker dies is resumed in place. See `crash-checkpoint.ts`.
     */
    crashCheckpoint: CrashCheckpointWriter
    deepWaterHandoffGuard: DeepWaterHandoffGuard
    /** The queue's per-job abort signal; a drain stops the loop through it. */
    drainSignal?: AbortSignal
    /** State from this run's own crash checkpoint, when it is being resumed. */
    resumeState?: LoopResumeState
    executorToolset: ExecutorToolset
    /**
     * D3 identity-tool admission, resolved once at run setup. Empty for every
     * ordinary run; a non-empty set means a DM-homed global agent on its own
     * home DM, on an interactive turn from a live human requester.
     */
    identityToolIds: ReadonlySet<string>
    projectDelegatedToolIds: ReadonlySet<string>
    projectOperatorToolIds: ReadonlySet<string>
    liveRequester: boolean
    initialMessages: ProviderMessage[]
    catalogGuides?: readonly CatalogGuide[]
    catalogGuideSourceUserId?: string | null
    inference: RunInference
    /** DeepWater turns retain their own recovery matrix and never suspend. */
    isHandoffTurn: boolean
    // Caller-owned accumulator: every main-loop, sub-agent AND compaction
    // invocation is pushed here live, so the run's spend is attributable even if
    // the loop throws before returning (see run-job's failure path).
    invocationSink: InvocationRecord[]
    mcpToolset: McpToolset
    /** Called when the run reacts, so the terminal path knows it already spoke. */
    onReacted?: () => void
    /**
     * Run preparation, started beside setup and settled once here, at the
     * seed point (docs/standards/run-preparation.md). Absent for a caller
     * that seeds nothing.
     */
    preparation?: RunPreparationHandle | null
    resolvedToolIds: Set<string>
    selectedOperationIds: ReadonlySet<string> | null
    // Durable thought log + coalesced live thinking events for the main agent.
    // A delegate sub-agent's reasoning stays silent; its tool steps get lines.
    thinkingRecorder: ThinkingRecorder
    toolPolicy: Record<string, boolean> | null
    // Wind-down instruction for the main loop, or null to disable (delegate
    // sub-agents and DeepWater handoff turns; non-interactive runs keep the
    // silent checkpoint + auto-continue path instead of a chat handover).
    windDownInstruction: string | null
  },
): Promise<LoopResult & { toolSet: RunToolSetOutcome }> => {
  // Run setup may have admitted memory, checkpoint or transcript material after
  // the initial plan record was created. Make that complete basis durable before
  // this loop can write a thought, a tool record, or any model-derived state.
  await persistCurrentRunBasis(deps.prisma, context)
  const allowedBuiltinDefinitions = BUILTIN_TOOL_DEFINITIONS.filter((definition) =>
    input.resolvedToolIds.has(definition.id),
  )
  const catalog = createRunToolCatalog({
    builtins: allowedBuiltinDefinitions,
    mcpToolset: input.mcpToolset,
    executorDescriptors: input.executorToolset.descriptors,
    additionalGuides: input.catalogGuides,
    selectedOperationIds: input.selectedOperationIds,
  })
  const localPrograms = await createLocalProgramRun({ catalog, toolset: input.executorToolset,
    resume: input.resumeState, selectedOperationIds: input.selectedOperationIds })
  if (input.resumeState) restoreRunCatalog(catalog, input.resumeState)
  // A resumed pending card call keeps its durable claim even when the loop
  // does not inject a second prepared batch.
  const prepared = await claimPreparedCardCall(deps.prisma, payload, context)
  // The seed point: the last moment before the first model call. A crash
  // restore above wins over any pick — the seed is a no-op on a restored set
  // — and the line is drawn only when something was seeded.
  const preparation = input.preparation
    ? await input.preparation.settle({
      catalog, mcpToolset: input.mcpToolset, preparedToolName: prepared?.call.toolName ?? null,
    })
    : null
  if (preparation?.seeded) await input.thinkingRecorder.appendStatus('prepared')
  // How the tools were used, for `run.timing`: the gateway's rounds, the
  // first useful call, and which preloaded operations were called at all.
  const toolUse = { catalogRounds: 0, firstUsefulToolAt: null as Date | null, used: new Set<string>() }
  const describeTool = createToolProgressDescriber({ catalog, mcpEntries: input.mcpToolset.entries })
  const mcpExposedNames = new Set(input.mcpToolset.entries.map((entry) => entry.exposedName))
  const mcpView = { handledNames: mcpExposedNames, dispatch: input.mcpToolset.dispatch }
  const builtinMetaNames = [TOOL_CATALOG_NAME]
  const unregisteredToolNames = new Set([
    ...mcpExposedNames,
    ...input.executorToolset.handledNames,
    ...builtinMetaNames,
  ])
  // Executor access is already authorized by its binding and reviewed policy.
  // Private chat context must not impose a second veto on that machine access.
  const externalContentToolNames = mcpExposedNames
  const mainToolDefs = catalog.snapshot().descriptors

  const delegateGate = createDelegateGate()

  const builtinToolExecutor = createBuiltinToolExecutor({
    resolvedBuiltinToolIds: input.resolvedToolIds,
    context,
    deps,
    jevLane: input.inference.jevLane,
    payload,
  })
  // A coding-session wait watches for the worker's drain between its reads,
  // keeps its one line in the thought process current instead of adding a
  // line per read, and ends where the run's own wallclock enters its
  // wind-down, so the agent still has time to say where the session stands.
  const executeExecutorTool = createExecutorToolExecution(deps, context, input.executorToolset, {
    onProgress: (toolName, line) => input.thinkingRecorder.replaceToolLine(toolName, line),
    runWindDownAt: Date.now() - (input.resumeState?.elapsedMs ?? 0) + input.budget.maxWallclockMs * WIND_DOWN_FRACTION,
    ...(input.drainSignal ? { signal: input.drainSignal } : {}),
  })
  const toolImages = createToolImageInference({
    files: fileServiceFor(deps.prisma),
    organizationId: context.channel.organizationId,
    prisma: deps.prisma,
    runId: context.run.id,
  })

  const contextPlan = buildContextPlan({
    model: context.agent.model,
    toolSchemaTokens: catalog.snapshot().schemaTokens,
  })

  const authorizeMainTool = (
    toolName: string,
    args: Record<string, unknown>,
    toolCallId: string,
    options: {
      consumeApprovalProof?: boolean
      maySuspendForApproval?: boolean
      skipAutoReview?: boolean
    } = {},
  ) =>
    authorizeToolExecution(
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
        skipAutoReview: options.skipAutoReview,
        resolvedBuiltinToolIds: input.resolvedToolIds,
        unregisteredToolNames,
        externalContentToolNames,
        // One hook per family, tried in order: each returns null for tools it
        // does not own, so adding a family costs one comparison rather than a
        // second gate the next family could forget to consult.
        structuralGate: composeStructuralGates([
          buildSocialCommentApprovalHook(deps.prisma, context, {
            actorContext: payload.actorContext,
            requesterUserId: effectiveUserIdOfActor(payload.actorContext),
          }),
          buildEmailSendApprovalHook(deps.prisma, context, payload.interactive === true),
          buildBrowserActApprovalHook(deps.prisma, context),
          buildMailboxSendApprovalHook(
            deps.prisma,
            context,
            effectiveUserIdOfActor(payload.actorContext),
          ),
          buildClientsReplyApprovalHook(deps.prisma, context, {
            purpose: payload.actorContext.actionContext.purpose,
            requesterUserId: effectiveUserIdOfActor(payload.actorContext),
          }),
        ]),
        maySuspendForApproval: options.maySuspendForApproval ?? !input.isHandoffTurn,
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
      {
        deepWaterHandoffGuard: input.deepWaterHandoffGuard,
        reviewProposedAction: async (reviewInput) => {
          const reviewed = await reviewProposedToolAction(input.inference.runUtility, reviewInput)
          input.invocationSink.push(...reviewed.invocations)
          return reviewed
        },
      },
    )

  // The gate a sub-agent's own calls pass: the main loop's, rebuilt for the
  // nested tool name. `mcpNames` are the MCP tools that sub-agent was shown;
  // a history lookup is shown none.
  const authorizeSubAgentTool = (mcpNames: ReadonlySet<string>) =>
    (nestedToolName: string, nestedArgs: Record<string, unknown>) =>
      authorizeToolExecution(
        deps.prisma,
        payload.actorContext,
        context,
        nestedToolName,
        nestedArgs,
        'sub-agent',
        {
          agentKind: context.agent.agentKind,
          allowedToolIds: input.allowedToolIds,
          // `identityToolIds` is deliberately NOT passed to a sub-agent: a
          // delegated turn is not the person's interactive turn, and the
          // identity tools are the person's own authority. (The one global
          // agent that has them denies `delegate` outright, so this arm is
          // unreachable today — it stays correct if that ever changes.)
          // Nor are the project-operator verbs, for the same reason.
          resolvedBuiltinToolIds: input.resolvedToolIds,
          unregisteredToolNames: new Set([...mcpNames, ...builtinMetaNames]),
          externalContentToolNames: new Set(mcpNames),
          maySuspendForApproval: false,
          parentAgentId: context.agent.parentAgentId,
          toolPolicy: input.toolPolicy,
        },
        {
          deepWaterHandoffGuard: input.deepWaterHandoffGuard,
          // The sub-agent's audit/ToolCall recording is out of scope for
          // this ordering change: nested denials keep the previous
          // silent behaviour while going through the same gate.
          emitAudit: async () => undefined,
        },
      )

  const executeInlineWorker = createInlineWorkerExecutor({
    authorize: authorizeSubAgentTool,
    builtin: builtinToolExecutor,
    channelId: context.channel.id,
    definitions: allowedBuiltinDefinitions,
    gate: delegateGate,
    inference: input.inference,
    invocationSink: input.invocationSink,
    mcpToolset: input.mcpToolset,
    selectedOperationIds: input.selectedOperationIds,
    preload: { enabled: input.preparation?.mode !== 'off', parentActiveIds: () => catalog.snapshot().activeIds },
    recordMcpGuidePage: (output) => recordMcpGuidePageSources(deps.prisma,
      context.consumedSources, input.mcpToolset.entries, output, context.channel),
    recordMcpLoadedSources: (operationIds) => recordMcpLoadedSources(deps.prisma,
      context.consumedSources, input.mcpToolset.entries, operationIds, context.channel),
    // A sub-agent's calls read in the thought process as the main loop's do.
    onToolStep: (name, args) => input.thinkingRecorder.appendToolLine(name, undefined, describeTool(name, args)),
    wrapToolCall: (name, _args, work) => meterDelegationInlineTool(deps.prisma, {
      agentId: context.agent.id, runId: context.run.id, name, inputSummary: 'Inline worker tool',
    }, work),
  })

  const executeAuthorizedTool = async (
    toolName: string,
    args: Record<string, unknown>,
    toolCallId: string,
    authorization: Extract<ToolAuthorizationDecision, { decision: 'allow' }>,
    signal?: AbortSignal,
  ) => {
    signal?.throwIfAborted()
    if (toolName === TOOL_CATALOG_NAME) toolUse.catalogRounds += 1
    else {
      toolUse.firstUsefulToolAt ??= new Date()
      if (catalog.isPinned(toolName)) toolUse.used.add(toolName)
    }
    if (toolName === TOOL_CATALOG_NAME) {
      if (args.action === 'open' && args.capabilityId === 'local-computers'
        && typeof args.server === 'string') {
        const source = localPrograms.sourceFor(args)
        if (typeof source === 'string') return { inputSummary: summarizeToolInput(args),
          output: source, success: false }
        const nested = { server: source.server, ...(source.executorId ? { executorId: source.executorId } : {}) }
        const checked = await authorizeMainTool('executor_mcp_tools', nested, toolCallId)
        if (checked.decision === 'deny') return checked.result
        if (checked.decision === 'suspend') return buildApprovalSuspensionResult(args, checked)
        const result = await localPrograms.inspect(source, toolCallId,
          typeof args.cursor === 'number' ? args.cursor : 0)
        return { inputSummary: summarizeToolInput(args), ...result }
      }
      const { loaded, ...result } = catalog.execute(args)
      if (result.success && args.action === 'open' && isConnectorGuidePage(args.capabilityId)) {
        await recordMcpGuidePageSources(deps.prisma, context.consumedSources,
          input.mcpToolset.entries, result.output, context.channel)
      }
      if (result.success && args.action === 'open' && args.capabilityId === 'agent-design'
        && input.catalogGuideSourceUserId) {
        context.consumedSources?.add({ scopeType: 'user', scopeId: input.catalogGuideSourceUserId })
      }
      // What the catalog loaded, a whole group included — not what the model named.
      if (loaded) {
        await recordMcpLoadedSources(deps.prisma, context.consumedSources, input.mcpToolset.entries, loaded,
          context.channel)
      }
      return { inputSummary: summarizeToolInput(args), ...result }
    }
    if (toolName === 'react') {
      input.onReacted?.()
    }
    const inlineResult = await executeInlineWorker(toolName, args, signal)
    if (inlineResult) return inlineResult
    if (mcpExposedNames.has(toolName)) {
      return input.mcpToolset.dispatch(toolName, args, toolCallId)
    }
    if (localPrograms.calls.has(toolName)) {
      const call = localPrograms.calls.get(toolName)!
      return executeExecutorTool('executor_mcp_call', {
        server: call.server, tool: call.tool, arguments: args,
        ...(call.executorId ? { executorId: call.executorId } : {}),
      }, toolCallId, authorization.toolActorContext)
    }
    if (input.executorToolset.handledNames.has(toolName)) {
      return executeExecutorTool(toolName, args, toolCallId, authorization.toolActorContext)
    }
    return builtinToolExecutor.executeAuthorized(toolName, args, toolCallId, authorization)
  }
  // Meta's tool protocol is namespaced and its models call `default.<tool>` for
  // a tool offered as `<tool>`; OpenAI's legacy shape did the same with
  // `functions.`. A prefix is dropped only when the remainder names a tool this
  // run actually offers, so a genuinely unknown name still fails as unknown.
  const isOfferedToolName = (name: string): boolean =>
    name === TOOL_CATALOG_NAME
    || name === 'react'
    || name === 'delegate'
    || input.resolvedToolIds.has(name)
    || mcpExposedNames.has(name)
    || input.executorToolset.handledNames.has(name)
    || localPrograms.calls.has(name)
  const normalizeToolName = (name: string): string => {
    if (isOfferedToolName(name)) return name
    const separator = name.indexOf('.')
    if (separator <= 0) return name
    const bare = name.slice(separator + 1)
    return isOfferedToolName(bare) ? bare : name
  }
  const mainDispatch = createCatalogDispatch({ authorize: authorizeMainTool, catalog,
    canonical: localPrograms.canonical, dispatchArgs: localPrograms.dispatchArgs,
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
  const effects = createToolEffectLedger(deps.prisma, {
    isExternalDispatch: (name) => localPrograms.calls.has(name) || externalDispatchPredicate({
      executorToolset: input.executorToolset,
      mcpView,
    })(name),
    normalizeToolName,
    runId: context.run.id,
  }, mainDispatch)

  // A pressed card button's prepared call runs before the model is asked anything.
  const loopResult = await runAgenticLoop({
    ...preparedLoopInput(prepared, input.inference.jevLane),
    budget: input.budget,
    cacheReadWeight: input.cacheReadWeight,
    ...(input.drainSignal ? { drainSignal: input.drainSignal } : {}),
    ...(input.resumeState ? { resume: input.resumeState } : {}),
    checkBudgetBlocked: input.checkBudgetBlocked,
    ...(input.windDownInstruction
      ? {
        windDownInstruction: input.windDownInstruction,
        // Once the model has been told to finish, new fan-out is refused
        // structurally as well as by instruction.
        onWindDown: () => delegateGate.closeForWindDown(),
      }
      : {}),
    contextPlan,
    contextPlanForTools: (schemaTokens) => buildContextPlan({
      model: context.agent.model, toolSchemaTokens: schemaTokens,
    }),
    getToolSnapshot: () => catalog.snapshot(),
    getLocalProgramSources: () => [...localPrograms.sources],
    ...createRunLoopLifecycle(deps, payload, context, {
      crashCheckpoint: input.crashCheckpoint, describeTool, inference: input.inference,
      invocationSink: input.invocationSink, thinkingRecorder: input.thinkingRecorder, normalizeToolName,
    }),
    executeTool: effects.executeTool,
    initialMessages: input.initialMessages,
    invocationSink: input.invocationSink,
    ...(effects.prepareTool ? { prepareTool: effects.prepareTool } : {}),
    // The run's tool images are read in only here, per call, from references.
    runInference: (messages, _captured, options, snapshot) => toolImages.infer((prepareMessages) =>
      input.inference.runMain(
        messages,
        options?.noTools ? [] : (snapshot ?? catalog.snapshot()).descriptors,
        { prepareMessages },
      )),
    // Executor tools go in call order, on their command TTL plus a margin, and
    // a timeout is the TTL's own fatal unknown outcome, never a retriable one.
    dispatchesInOrder: (name) => input.executorToolset.handledNames.has(normalizeToolName(name))
      || localPrograms.calls.has(normalizeToolName(name)),
    // Breaker and loop counts go under the offered name, so `default.executor_mcp_call`
    // is keyed by its program and tool like the bare name is.
    normalizeToolName,
    toolTimeoutError: (name, toolCallId) => input.executorToolset.timeoutErrorFor(
      localPrograms.calls.has(normalizeToolName(name)) ? 'executor_mcp_call' : normalizeToolName(name), toolCallId)
      ?? input.mcpToolset.timeoutErrorFor(normalizeToolName(name)),
    toolTimeoutMsFor: (name) => inlineWorkerTimeoutMs(normalizeToolName(name))
      ?? (input.executorToolset.handledNames.has(normalizeToolName(name))
        || localPrograms.calls.has(normalizeToolName(name))
        ? input.executorToolset.timeoutMsFor(localPrograms.calls.has(normalizeToolName(name))
          ? 'executor_mcp_call' : normalizeToolName(name)) : undefined),
    tools: mainToolDefs,
  })

  if (prepared) await recordPreparedCardOutcome(deps.prisma, prepared, { ...loopResult, runId: context.run.id })
  // Main-loop, delegate and compaction invocations were all accumulated into
  // the shared sink, which backs loopResult.invocations — nothing to append.
  return {
    ...loopResult,
    toolSet: {
      activeToolIds: catalog.snapshot().activeIds,
      catalogRounds: toolUse.catalogRounds,
      firstUsefulToolAt: toolUse.firstUsefulToolAt,
      preloadedCount: preparation?.record.tools.seeded.length ?? 0,
      preloadedUsedCount: toolUse.used.size,
    },
  }
}
