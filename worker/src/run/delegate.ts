import type {
  CatalogOperation,
  InferenceResult,
  InvocationRecord,
  ProviderMessage,
  ToolSchemaDescriptor,
  ToolCatalog,
} from '@nessie/runtime'
import { TOOL_CATALOG_NAME } from '@nessie/runtime'
import { AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION, SYSTEM_TOOL_FEEDBACK_INSTRUCTION } from '@nessie/schemas'
import { runAgenticLoop } from './agentic-loop.js'
import { buildContextPlan } from './context-window.js'
import type { BudgetLimits } from './loop-budget.js'
import type { LoopResumeState } from './loop-resume.js'
import { DELEGATE_BUDGET } from './run-budget.js'
import { INLINE_WORKER_DENIED_TOOL_IDS, inlineWorkerSignal } from './inline-worker-policy.js'
import { isConnectorGuidePage } from './mcp-disclosure.js'
import type { McpToolset } from './mcp-toolset.js'
import type { ExecutorToolset } from './executor-toolset.js'
import { localProgramTimingName, type createLocalProgramRun } from './local-program-catalog.js'
import { summarizeToolInput } from './tool-util.js'
import type { AgenticToolResult } from './tools.js'
import type { ToolActorContext, ToolAuthorizationDecision } from './execute/tool-authorization.js'
import { AGENT_SECRET_SAFETY_INSTRUCTION } from './execute/prompt.js'
import { coverProviderInputComponent } from './execute/provenanced-provider-input.js'
import type { IsolatedWorkerContext } from './execute/isolated-worker-context.js'
import {
  PRODUCT_AWARENESS_TOKEN_RESERVE, withProductAwareness, type ProductAgentIdentity, type ProductConversation,
} from './execute/product-awareness.js'
import type { RefreshProductAccess } from './execute/product-access-context.js'

/** The rules every disposable worker follows, `delegate` and capability workers alike. */
export const SUB_AGENT_RULES = [
  SYSTEM_TOOL_FEEDBACK_INSTRUCTION,
  AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION,
  'Use the available tools to gather facts. Do not invent results.',
  'Be concise. Return a short, direct answer the parent can paste into a conversation.',
  'If a tool fails, try at most one alternative; otherwise report the failure plainly.',
  'Do not ask follow-up questions. Make the best decision with the information you have.',
  AGENT_SECRET_SAFETY_INSTRUCTION,
  'You cannot delegate further. Stop when you have an answer or when no progress is possible.',
].map((rule) => `- ${rule}`).join('\n')

const SUB_AGENT_SYSTEM_PROMPT = 'You are a focused sub-agent dispatched by another agent to complete a single task '
  + `using external tools (MCP).\n\nRules:\n${SUB_AGENT_RULES}`

export type DelegateToolResultCapture = {
  output: string
  success: boolean
  toolName: string
}

export type DelegateRunner = (
  messages: ProviderMessage[],
  tools: ToolSchemaDescriptor[],
  captured?: { toolResults: DelegateToolResultCapture[]; signal?: AbortSignal },
) => Promise<InferenceResult>

export type DelegateExecuteContext = {
  agent?: ProductAgentIdentity
  conversation?: ProductConversation
  refreshProductAccess?: RefreshProductAccess
  selectedOperationIds?: ReadonlySet<string> | null
  workerContext?: IsolatedWorkerContext
  /** The run's own model, which every inline worker runs on. */
  model?: string | null
  contextWindowTokens?: number | null
  outputReserveTokens?: number | null
  signal?: AbortSignal
  wrapToolCall?: (
    name: string, args: Record<string, unknown>,
    work: (signal?: AbortSignal, expiresBy?: Date) => Promise<AgenticToolResult>,
    activeMs?: number,
    /** The call reaches an MCP server or a computer; anything else is Nessie's own builtin. */
    leavesNessie?: boolean,
  ) => Promise<AgenticToolResult>
  mcpToolset: McpToolset
  /** Independent child projection over freshly authorized operations. */
  catalog: ToolCatalog
  localPrograms?: Awaited<ReturnType<typeof createLocalProgramRun>>
  executorToolset?: ExecutorToolset
  executeExecutorTool?: (
    name: string, args: Record<string, unknown>, id: string, actor: ToolActorContext,
    signal?: AbortSignal, expiresBy?: Date,
  ) => Promise<AgenticToolResult>
  /** Bound to call runInferenceGraph with sub-agent-specific tools each turn. */
  runInference: DelegateRunner
  /**
   * The same pre-dispatch authorization gate the main loop runs, rebuilt for
   * the actual nested tool name: a sub-agent's builtin or MCP call is
   * authorized as itself, never under the outer `delegate` tool's context.
   */
  authorizeSubAgentTool: (
    toolName: string,
    args: Record<string, unknown>,
  ) => Promise<ToolAuthorizationDecision>
  /** Builtin tool executor for non-MCP tools (excluding `delegate` to prevent recursion). */
  executeBuiltinTool: (
    toolName: string,
    args: Record<string, unknown>,
    toolCallId: string,
    toolActorContext: ToolActorContext,
    gmailDraftSendApproved?: true,
    signal?: AbortSignal, expiresBy?: Date,
    hostedEmailSend?: import('./execute/hosted-email-send.js').HostedEmailSendCapability,
    ticketPublicationReceipt?: import('@nessie/team-admin').TicketPublicationReceipt,
  ) => Promise<AgenticToolResult>
  builtinNames: ReadonlySet<string>
  recordMcpGuidePage?: (output: string) => Promise<void>
  recordMcpLoadedSources?: (operationIds: unknown) => Promise<void>
  /**
   * Each call the sub-agent starts, for the parent run's thought process —
   * which says what the step does, never its arguments. Its reasoning stays
   * silent.
   */
  onToolStep?: (toolName: string, args: Record<string, unknown>) => Promise<void>
}

export type DelegateResult = AgenticToolResult & {
  invocations: InvocationRecord[]
  iterations: number
  toolCallsUsed: number
  exhaustedBudget: string | null
}

const buildInitialMessages = (task: string, hint: string | undefined): ProviderMessage[] => {
  const messages: ProviderMessage[] = [
    coverProviderInputComponent(
      { role: 'system', content: SUB_AGENT_SYSTEM_PROMPT },
      'prompt_system',
    ),
  ]
  const userParts = [`Task:\n${task}`]
  if (hint && hint.trim()) {
    userParts.push(`Hint: ${hint}`)
  }
  messages.push(coverProviderInputComponent(
    { role: 'user', content: userParts.join('\n\n') },
    'loop_instruction',
  ))
  return messages
}

/** A refusal before any inference: nothing ran, nothing was spent. */
export const refusedWorker = (inputSummary: string, output: string, correctable?: true): DelegateResult => ({
  inputSummary, output, success: false, ...(correctable ? { correctable } : {}),
  invocations: [], iterations: 0, toolCallsUsed: 0, exhaustedBudget: null,
})

/** The operation through which an isolated worker inspects its own retained evidence. */
export const workerContextOperation = (descriptor: ToolSchemaDescriptor): CatalogOperation => ({
  capabilityId: 'working-context', capabilityLabel: 'Working context',
  capabilityBrief: 'Inspect and maintain this isolated worker context.', descriptor,
  summary: descriptor.description,
})

export const runDelegate = async (
  args: Record<string, unknown>,
  ctx: DelegateExecuteContext,
): Promise<DelegateResult> => {
  const task = typeof args['task'] === 'string' ? args['task'] : ''
  const hintRaw = args['hint']
  const hint = typeof hintRaw === 'string' ? hintRaw : undefined
  const inputSummary = summarizeToolInput({ task: task.slice(0, 160), hint })

  if (!task.trim() || task.length > 8_000 || (hint?.length ?? 0) > 8_000) {
    return refusedWorker(inputSummary, 'delegate failed: "task" is required.')
  }
  if (ctx.workerContext) {
    const descriptor = ctx.workerContext.toolDescriptor
    ctx.catalog.addOperations([workerContextOperation(descriptor)])
    ctx.catalog.execute({ action: 'load', operationIds: [descriptor.toolName] })
  }
  return runInlineWorkerLoop(ctx, { toolName: 'delegate', budget: DELEGATE_BUDGET, inputSummary,
    initialMessages: buildInitialMessages(task, hint), resume: ctx.workerContext?.resume ?? null })
}

/**
 * The disposable worker core: one bounded loop over the context's catalog,
 * every nested call through the same gate. `delegate` and capability workers
 * differ only in their catalog, messages, budget and whether they resume.
 */
export const runInlineWorkerLoop = async (ctx: DelegateExecuteContext, run: {
  /** The outer tool, as the worker's own failure text names it. */
  toolName: string
  budget: BudgetLimits & { maxWallclockMs: number }
  inputSummary: string
  initialMessages: ProviderMessage[]
  resume: LoopResumeState | null
}): Promise<DelegateResult> => {
  const { inputSummary } = run
  const signal = inlineWorkerSignal(run.budget.maxWallclockMs, ctx.signal)
  ctx.catalog.dropOperations([...INLINE_WORKER_DENIED_TOOL_IDS])
  ctx.catalog.execute({ action: 'load', operationIds: ['system_tool_feedback'] })
  const tools = ctx.catalog.snapshot().descriptors

  if (tools.length === 0) {
    return refusedWorker(inputSummary, `${run.toolName} failed: no MCP or builtin tools available to the sub-agent.`)
  }

  const mcpExposedNames = new Set(ctx.mcpToolset.entries.map((entry) => entry.exposedName))

  const executeWorkerTool = async (
    toolName: string, toolArgs: Record<string, unknown>, toolCallId: string,
    boundedSignal = signal, expiresBy?: Date,
  ): Promise<AgenticToolResult> => {
      const effectSignal = AbortSignal.any([signal, boundedSignal])
      effectSignal.throwIfAborted()
      if (ctx.workerContext && toolName === ctx.workerContext.toolDescriptor.toolName) return {
        inputSummary: summarizeToolInput(toolArgs),
        ...await ctx.workerContext.executeContextView(toolArgs, toolCallId, effectSignal),
      }
      if (toolName === TOOL_CATALOG_NAME) {
        if ((toolArgs.action === 'open' || toolArgs.action === 'search')
          && toolArgs.capabilityId === 'local-computers' && toolArgs.server) {
          const source = ctx.localPrograms?.sourceFor(toolArgs)
          if (!source || typeof source === 'string') return {
            inputSummary: summarizeToolInput(toolArgs), success: false,
            output: typeof source === 'string' ? source : 'Local program discovery is unavailable.',
          }
          const nested = { server: source.server, ...(source.executorId ? { executorId: source.executorId } : {}) }
          const checked = await ctx.authorizeSubAgentTool('executor_mcp_tools', nested)
          if (checked.decision !== 'allow') {
            return checked.decision === 'deny'
              ? checked.result
              : {
                inputSummary: summarizeToolInput(toolArgs),
                output: 'This nested tool call requires approval from the main run.',
                success: false,
              }
          }
          const answer = await ctx.localPrograms!.inspect(source, toolCallId,
            Number(toolArgs.cursor) || 0, toolArgs.query, effectSignal)
          if (answer.toolCallRecordId) await ctx.executorToolset?.finishCatalogRead(
            answer.toolCallRecordId, answer.success, source.executorId,
          )
          return { inputSummary: summarizeToolInput(toolArgs), ...answer }
        }
        const { loaded, ...result } = ctx.catalog.execute(toolArgs)
        if (result.selectionError || (result.success && (toolArgs.action === 'search'
          || (toolArgs.action === 'open' && isConnectorGuidePage(toolArgs.capabilityId))))) {
          await ctx.recordMcpGuidePage?.(result.output)
        }
        if (loaded) await ctx.recordMcpLoadedSources?.(loaded)
        return { inputSummary: summarizeToolInput(toolArgs), ...result }
      }
      // Before the catalog check: a denied tool is never in a worker's catalog,
      // and "load it first" would send the worker looking for it.
      if (INLINE_WORKER_DENIED_TOOL_IDS.has(toolName)) {
        return {
          inputSummary: summarizeToolInput(toolArgs),
          output: 'Nested delegation is not allowed inside a sub-agent.',
          success: false,
        }
      }
      if (toolName !== TOOL_CATALOG_NAME
        && (!ctx.catalog.hasOperation(toolName) || !ctx.catalog.isActive(toolName))) {
        return { inputSummary: summarizeToolInput(toolArgs),
          output: `Load ${toolName} with tool_catalog before calling it.`, success: false }
      }
      ctx.catalog.markUsed(toolName)
      // Gate before dispatch: the sub-agent's builtins and MCP calls pass the
      // same registry/policy/approval evaluation as the main loop, with the
      // authorization context rebuilt for this nested tool name.
      const canonical = ctx.localPrograms?.canonical(toolName, toolArgs) ?? { name: toolName, args: toolArgs }
      const authorization = await ctx.authorizeSubAgentTool(canonical.name, canonical.args)
      if (authorization.decision !== 'allow') {
        return authorization.decision === 'deny'
          ? authorization.result
          : {
            inputSummary: summarizeToolInput(toolArgs),
            output: 'This nested tool call requires approval from the main run.',
            success: false,
          }
      }
      const dispatchArgs = authorization.executionArgs ?? canonical.args
      if (mcpExposedNames.has(toolName)) {
        const dispatch = () => ctx.mcpToolset.dispatch(
          toolName, dispatchArgs, toolCallId, effectSignal, authorization.approvedAdvertisingWrite,
        )
        return dispatch()
      }
      if (ctx.executorToolset?.handledNames.has(canonical.name) && ctx.executeExecutorTool) {
        const dispatch = () => ctx.executeExecutorTool!(canonical.name, dispatchArgs,
          toolCallId, authorization.toolActorContext, effectSignal, expiresBy)
        return dispatch()
      }
      if (ctx.builtinNames.has(toolName)) {
        const dispatch = () => ctx.executeBuiltinTool(
          toolName,
          dispatchArgs,
          toolCallId,
          authorization.toolActorContext,
          authorization.gmailDraftSendApproved,
          effectSignal, expiresBy, authorization.hostedEmailSend,
          authorization.ticketPublicationReceipt,
        )
        return dispatch()
      }
      return {
        inputSummary: summarizeToolInput(toolArgs),
        output: `Sub-agent attempted to call a tool not in its toolset: ${toolName}`,
        success: false,
      }
  }

  const loopResult = await runAgenticLoop({
    budget: run.budget,
    ...(ctx.workerContext ? { contextController: ctx.workerContext.controller,
      invocationSink: ctx.workerContext.invocationSink } : {}),
    ...(run.resume ? { resume: run.resume } : {}),
    checkCancelled: async () => signal.aborted,
    callbacks: {
      onIterationStart: async () => undefined,
      onToolCallStart: async (toolName, toolArgs) => { await ctx.onToolStep?.(toolName, toolArgs) },
      onToolCallEnd: async () => undefined,
      onTextDelta: async () => undefined,
      onBudgetExhausted: async () => undefined,
      ...(ctx.workerContext ? { onCheckpoint: ctx.workerContext.onCheckpoint } : {}),
    },
    executeTool: async (toolName, toolArgs, toolCallId) => {
      const dispatch = (boundedSignal?: AbortSignal, expiresBy?: Date) =>
        executeWorkerTool(toolName, toolArgs, toolCallId, boundedSignal, expiresBy)
      const timingName = localProgramTimingName(toolName, toolArgs, ctx.localPrograms?.calls ?? new Map())
      const activeMs = ctx.executorToolset?.timeoutMsFor(timingName)
      const canonicalName = ctx.localPrograms?.canonical(toolName, toolArgs).name ?? toolName
      const leavesNessie = mcpExposedNames.has(toolName)
        || Boolean(ctx.executorToolset?.handledNames.has(canonicalName))
      const result = ctx.wrapToolCall
        ? await ctx.wrapToolCall(toolName, toolArgs, dispatch, activeMs, leavesNessie) : await dispatch()
      return await ctx.workerContext?.retainResult(toolCallId, result) ?? result
    },
    initialMessages: run.initialMessages,
    contextPlanForTools: (schemaTokens) => buildContextPlan({ model: ctx.model,
      reservedInstructionTokens: PRODUCT_AWARENESS_TOKEN_RESERVE,
      contextWindowTokens: ctx.contextWindowTokens,
      outputReserveTokens: ctx.outputReserveTokens,
      toolSchemaTokens: schemaTokens }),
    getToolSnapshot: () => ctx.catalog.snapshot(),
    runInference: async (messages, captured, _options, snapshot) => {
      signal.throwIfAborted()
      const access = { agent: ctx.agent, conversation: ctx.conversation, catalog: ctx.catalog,
        mcpToolset: ctx.mcpToolset, executorToolset: ctx.executorToolset,
        selectedOperationIds: ctx.selectedOperationIds }
      const informed = withProductAwareness(messages, await ctx.refreshProductAccess?.(access) ?? access)
      return ctx.runInference(
        await ctx.workerContext?.admitProviderContext(informed) ?? informed,
        (snapshot ?? ctx.catalog.snapshot()).descriptors,
        {
          signal,
          toolResults: (captured?.toolResults ?? []).map((toolResult) => ({
            output: toolResult.output,
            success: toolResult.success,
            toolName: toolResult.toolName ?? '',
          })),
        },
      )
    },
    toolTimeoutMsFor: (name, args) => ctx.executorToolset?.timeoutMsFor(
      localProgramTimingName(name, args, ctx.localPrograms?.calls ?? new Map())),
    dispatchesInOrder: (name, args) => ctx.executorToolset?.handledNames.has(
      localProgramTimingName(name, args, ctx.localPrograms?.calls ?? new Map())) === true,
    toolTimeoutError: (name, toolCallId, args) => ctx.executorToolset?.timeoutErrorFor(
      localProgramTimingName(name, args, ctx.localPrograms?.calls ?? new Map()), toolCallId)
      ?? ctx.mcpToolset.timeoutErrorFor(name),
    tools,
  })

  const finalText = loopResult.finalText.trim()
  const success = !loopResult.cancelled && !loopResult.exhaustedBudget && finalText.length > 0

  const output = finalText.length > 0
    ? finalText
    : `${run.toolName} exhausted budget (${loopResult.exhaustedBudget ?? 'unknown'}) without producing an answer.`

  const evidence = await ctx.workerContext?.evidenceReceipt?.()
  return {
    inputSummary,
    ...(evidence ? { workerEvidence: evidence } : {}),
    output: evidence ? `${JSON.stringify({ workerEvidence: evidence })}\n${output}` : output,
    success,
    invocations: loopResult.invocations,
    iterations: loopResult.iterations,
    toolCallsUsed: loopResult.toolCallsUsed,
    exhaustedBudget: loopResult.exhaustedBudget,
  }
}
