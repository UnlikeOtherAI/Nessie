import {
  CAPABILITY_USE_TOOL_ID,
  HISTORY_LOOKUP_TOOL_ID,
  type BuiltinToolDefinition,
  type InvocationRecord,
} from '@nessie/runtime'
import { GoalBudgetError } from '@nessie/team-admin'
import {
  capabilityWorkerCatalog, parseCapabilityUse, planCapabilityWorker, runCapabilityWorker,
  type CapabilityUse, type CapabilityWorkerPlan,
} from '../capability-worker.js'
import { runDelegate, type DelegateExecuteContext } from '../delegate.js'
import { runHistoryLookup } from '../history-lookup.js'
import { capabilityWorkerKey, INLINE_WORKER_DENIED_TOOL_IDS } from '../inline-worker-policy.js'
import { createRunToolCatalog, runCatalogMembers, runCatalogWindowTokens } from '../tool-catalog-adapter.js'
import type { McpToolset } from '../mcp-toolset.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import { createLocalProgramRun } from '../local-program-catalog.js'
import { summarizeToolInput } from '../tool-util.js'
import type { AgenticToolResult } from '../tools.js'
import type { createBuiltinToolExecutor } from './builtin-runtime-context.js'
import type { IsolatedWorkerContext } from './isolated-worker-context.js'
import type { RunInference } from './run-inference.js'
import type { ProductAgentIdentity } from './product-awareness.js'

const INLINE_WORKER_TOOL_IDS: ReadonlySet<string> = new Set([
  'delegate', HISTORY_LOOKUP_TOOL_ID, CAPABILITY_USE_TOOL_ID,
])

/** The tools the worker runs itself, as an orchestrating call over nested, separately admitted work. */
export const isInlineWorkerTool = (name: string): boolean => INLINE_WORKER_TOOL_IDS.has(name)

/** What every worker path returns: its outer result and the inference it spent. */
type WorkerOutcome = AgenticToolResult & { invocations: InvocationRecord[] }

/** One capability worker for the run: its plan, context, catalog, and the calls queued on it. */
type CapabilitySession = {
  plan: CapabilityWorkerPlan
  workerContext: IsolatedWorkerContext
  catalog: ReturnType<typeof capabilityWorkerCatalog>
  localPrograms?: Awaited<ReturnType<typeof createLocalProgramRun>>
  queue: Promise<unknown>
}

/** Every disposable worker path shares the same admission and schema boundary; helpers inherit cancellation. */
export const createInlineWorkerExecutor = (input: {
  agent: ProductAgentIdentity
  conversation?: DelegateExecuteContext['conversation']
  refreshProductAccess?: DelegateExecuteContext['refreshProductAccess']
  model?: string | null
  contextWindowTokens?: number | null
  outputReserveTokens?: number | null
  authorize: (names: ReadonlySet<string>) => DelegateExecuteContext['authorizeSubAgentTool']
  builtin: ReturnType<typeof createBuiltinToolExecutor>
  channelId: string
  definitions: BuiltinToolDefinition[]
  inference: RunInference
  invocationSink: InvocationRecord[]
  mcpToolset: McpToolset
  executorToolset?: ExecutorToolset
  executeExecutorTool?: DelegateExecuteContext['executeExecutorTool']
  selectedOperationIds: ReadonlySet<string> | null
  recordMcpGuidePage?: DelegateExecuteContext['recordMcpGuidePage']
  recordMcpLoadedSources?: DelegateExecuteContext['recordMcpLoadedSources']
  onToolStep?: DelegateExecuteContext['onToolStep']
  wrapToolCall: NonNullable<DelegateExecuteContext['wrapToolCall']>
  createWorkerContext?: (workerKey: string) => Promise<NonNullable<DelegateExecuteContext['workerContext']>>
}) => {
  // Match createSubAgentToolAuthorizer: the main turn's project, identity and live
  // requester grants never pass to an inline worker. Filter before catalog creation
  // so discovery and lazy loading cannot offer operations that always fail here.
  const definitions = input.definitions.filter(tool => !INLINE_WORKER_DENIED_TOOL_IDS.has(tool.id)
    && !tool.requiresLiveRequester
    && (!tool.personalAssistantOnly
      || (input.agent?.agentKind === 'personal_assistant' && !tool.identityDelegatedOnly)))
  const mcpExposedNames = new Set(input.mcpToolset.entries.map((entry) => entry.exposedName))
  const catalogInput = {
    codingSessions: input.executorToolset?.t3Tools?.catalog,
    builtins: definitions, mcpToolset: input.mcpToolset,
    executorDescriptors: input.executorToolset?.descriptors ?? [],
    selectedOperationIds: input.selectedOperationIds,
    contextWindowTokens: input.contextWindowTokens,
  }
  const createWorkerContext = input.createWorkerContext
  const workerTools = (
    catalog: DelegateExecuteContext['catalog'], localPrograms: DelegateExecuteContext['localPrograms'],
    workerContext: IsolatedWorkerContext, signal: AbortSignal | undefined, outerCallId: string,
  ): DelegateExecuteContext & { workerContext: IsolatedWorkerContext } => ({
    agent: input.agent,
    conversation: input.conversation,
    refreshProductAccess: input.refreshProductAccess,
    selectedOperationIds: input.selectedOperationIds,
    workerContext,
    model: input.model,
    contextWindowTokens: input.contextWindowTokens,
    outputReserveTokens: input.outputReserveTokens,
    signal,
    wrapToolCall: input.wrapToolCall,
    catalog, localPrograms,
    executorToolset: input.executorToolset,
    executeExecutorTool: input.executeExecutorTool,
    mcpToolset: input.mcpToolset,
    recordMcpGuidePage: input.recordMcpGuidePage,
    recordMcpLoadedSources: input.recordMcpLoadedSources,
    onToolStep: input.onToolStep,
    runInference: input.inference.runWorker,
    authorizeSubAgentTool: input.authorize(mcpExposedNames),
    executeBuiltinTool: (tool, values, id, actor, gmailDraftSendApproved,
      signal, expiresBy, hostedEmailSend, ticketPublicationReceipt) =>
      input.builtin.execute(tool, values, actor, tool === 'system_tool_feedback' ? `${outerCallId}:${id}` : id, {
        gmailDraftSendApproved, signal, expiresBy, hostedEmailSend, ticketPublicationReceipt, researchCatalog: catalog,
      }),
    builtinNames: new Set(definitions.map((definition) => definition.id)),
  })
  const outer = (result: WorkerOutcome): AgenticToolResult => ({
    inputSummary: result.inputSummary, output: result.output, success: result.success,
    ...(result.correctable ? { correctable: result.correctable } : {}),
    ...(result.workerEvidence ? { workerEvidence: result.workerEvidence } : {}),
  })
  // A child admission can fail after earlier turns were already metered. Keep
  // those observed invocations in the parent run's spend; the root
  // reservations remain authoritative independently.
  const settle = async (
    args: Record<string, unknown>, sink: () => InvocationRecord[], work: () => Promise<WorkerOutcome>,
  ): Promise<AgenticToolResult> => {
    try {
      const result = await work()
      input.invocationSink.push(...result.invocations)
      return outer(result)
    } catch (error) {
      input.invocationSink.push(...sink())
      if (!(error instanceof GoalBudgetError) || !['GOAL_CHILD_CAPACITY', 'GOAL_CAPACITY_HELD'].includes(error.code)) {
        throw error
      }
      return { inputSummary: summarizeToolInput(args), success: false,
        output: error.code === 'GOAL_CAPACITY_HELD'
          ? 'This helper could not start before another helper released its reserved capacity.'
          : 'The shared allowance has too little remaining capacity for this helper.' }
    }
  }

  // Kept for the run: a later call for the same capability and group
  // continues that worker instead of starting another.
  const sessions = new Map<string, Promise<CapabilitySession>>()
  const openSession = (key: string, plan: CapabilityWorkerPlan): Promise<CapabilitySession> => {
    const opening = (async () => {
      const workerContext = await createWorkerContext!(key)
      const catalog = capabilityWorkerCatalog(plan, workerContext.toolDescriptor)
      const localPrograms = input.executorToolset ? await createLocalProgramRun({
        catalog, toolset: input.executorToolset, selectedOperationIds: input.selectedOperationIds,
      }) : undefined
      return { plan, workerContext, catalog, localPrograms, queue: Promise.resolve() }
    })()
    sessions.set(key, opening)
    opening.catch(() => sessions.delete(key))
    return opening
  }
  const useCapability = async (
    args: Record<string, unknown>, use: CapabilityUse, opening: Promise<CapabilitySession>,
    signal: AbortSignal | undefined, toolCallId: string,
  ): Promise<AgenticToolResult> => {
    const session = await opening
    // One call at a time per worker: each continues the transcript the last left.
    const call = session.queue.then(() => settle(args, () => session.workerContext.invocationSink, () =>
      runCapabilityWorker(use, session.plan,
        workerTools(session.catalog, session.localPrograms, session.workerContext, signal, toolCallId))))
    session.queue = call.catch(() => undefined)
    return call
  }

  return async (
    name: string, args: Record<string, unknown>, signal?: AbortSignal, toolCallId?: string,
  ): Promise<AgenticToolResult | null> => {
    if (!isInlineWorkerTool(name)) return null
    signal?.throwIfAborted()
    if (!toolCallId || !createWorkerContext) return {
      inputSummary: summarizeToolInput(args), output: 'The isolated worker context is unavailable.', success: false,
    }
    if (name === CAPABILITY_USE_TOOL_ID) {
      const use = parseCapabilityUse(args)
      if (!('task' in use)) return outer(use)
      const key = capabilityWorkerKey(args)!
      const open = sessions.get(key)
      const plan = open ? null : planCapabilityWorker(runCatalogMembers(catalogInput), use,
        runCatalogWindowTokens(catalogInput))
      if (plan && !('systemPrompt' in plan)) return outer(plan)
      return useCapability(args, use, open ?? openSession(key, plan!), signal, toolCallId)
    }
    const catalog = createRunToolCatalog(catalogInput)
    const workerContext = await createWorkerContext(toolCallId)
    const localPrograms = input.executorToolset ? await createLocalProgramRun({
      catalog, toolset: input.executorToolset, selectedOperationIds: input.selectedOperationIds,
    }) : undefined
    return settle(args, () => workerContext.invocationSink, () => name === HISTORY_LOOKUP_TOOL_ID
      ? runHistoryLookup(args, {
        agent: input.agent,
        conversation: input.conversation,
        workerContext,
        model: input.model,
        contextWindowTokens: input.contextWindowTokens,
        outputReserveTokens: input.outputReserveTokens,
        signal,
        wrapToolCall: input.wrapToolCall,
        authorizeSubAgentTool: input.authorize(new Set()),
        channelId: typeof args['channelId'] === 'string' && args['channelId'].trim()
          ? args['channelId'].trim() : input.channelId,
        definitions: input.definitions,
        executeBuiltinTool: (tool, values, id, actor, signal, expiresBy) =>
          input.builtin.execute(tool, values, actor, tool === 'system_tool_feedback' ? `${toolCallId}:${id}` : id, { signal, expiresBy }),
        runInference: input.inference.runWorker,
      })
      : runDelegate(args, workerTools(catalog, localPrograms, workerContext, signal, toolCallId)))
  }
}
