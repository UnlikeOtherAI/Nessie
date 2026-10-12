import {
  HISTORY_LOOKUP_TOOL_ID,
  type BuiltinToolDefinition,
  type InvocationRecord,
} from '@nessie/runtime'
import { GoalBudgetError } from '@nessie/team-admin'
import { runDelegate, type DelegateExecuteContext } from '../delegate.js'
import { runHistoryLookup } from '../history-lookup.js'
import { INLINE_WORKER_DENIED_TOOL_IDS } from '../inline-worker-policy.js'
import { createRunToolCatalog } from '../tool-catalog-adapter.js'
import type { McpToolset } from '../mcp-toolset.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import { createLocalProgramRun } from '../local-program-catalog.js'
import { DELEGATE_BUDGET, HISTORY_LOOKUP_BUDGET, type DelegateGate } from '../run-budget.js'
import { summarizeToolInput } from '../tool-util.js'
import type { AgenticToolResult } from '../tools.js'
import type { createBuiltinToolExecutor } from './builtin-runtime-context.js'
import type { RunInference } from './run-inference.js'
import type { ProductAgentIdentity } from './product-awareness.js'

export const inlineWorkerTimeoutMs = (name: string): number | undefined => {
  if (name === 'delegate') return DELEGATE_BUDGET.maxWallclockMs + 5_000
  if (name === HISTORY_LOOKUP_TOOL_ID) return HISTORY_LOOKUP_BUDGET.maxWallclockMs + 5_000
  return undefined
}

/** Both disposable worker paths share the same admission, schema and deadline boundary. */
export const createInlineWorkerExecutor = (input: {
  agent: ProductAgentIdentity
  contextWindowTokens?: number | null
  outputReserveTokens?: number | null
  authorize: (names: ReadonlySet<string>) => DelegateExecuteContext['authorizeSubAgentTool']
  builtin: ReturnType<typeof createBuiltinToolExecutor>
  channelId: string
  definitions: BuiltinToolDefinition[]
  gate: DelegateGate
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
  const definitions = input.definitions.filter((tool) => !INLINE_WORKER_DENIED_TOOL_IDS.has(tool.id))
  const mcpNames = new Set([...input.mcpToolset.entries.map((entry) => entry.exposedName),
    ...(input.executorToolset?.handledNames ?? [])])
  return async (
    name: string, args: Record<string, unknown>, signal?: AbortSignal, toolCallId?: string,
  ): Promise<AgenticToolResult | null> => {
    if (name !== 'delegate' && name !== HISTORY_LOOKUP_TOOL_ID) return null
    signal?.throwIfAborted()
    if (!toolCallId || !input.createWorkerContext) return {
      inputSummary: summarizeToolInput(args), output: 'The isolated worker context is unavailable.', success: false,
    }
    if (!input.gate.tryAcquire()) return {
      inputSummary: summarizeToolInput(args), output: input.gate.overLimitMessage(name), success: false,
    }
    const catalog = createRunToolCatalog({
      builtins: definitions, mcpToolset: input.mcpToolset,
      executorDescriptors: input.executorToolset?.descriptors ?? [],
      selectedOperationIds: input.selectedOperationIds,
    })
    const workerContext = await input.createWorkerContext(toolCallId)
    const localPrograms = input.executorToolset ? await createLocalProgramRun({
      catalog, toolset: input.executorToolset, selectedOperationIds: input.selectedOperationIds,
    }) : undefined
    try {
      const result = name === HISTORY_LOOKUP_TOOL_ID
        ? await runHistoryLookup(args, {
          agent: input.agent,
          workerContext,
          contextWindowTokens: input.contextWindowTokens,
          outputReserveTokens: input.outputReserveTokens,
          signal,
          wrapToolCall: input.wrapToolCall,
          authorizeSubAgentTool: input.authorize(new Set()),
          channelId: typeof args['channelId'] === 'string' && args['channelId'].trim()
            ? args['channelId'].trim() : input.channelId,
          definitions: input.definitions,
          executeBuiltinTool: (tool, values, id, actor, signal, expiresBy) =>
            input.builtin.execute(tool, values, actor, id, { signal, expiresBy }),
          runInference: input.inference.runWorker,
        })
        : await runDelegate(args, {
          agent: input.agent,
          selectedOperationIds: input.selectedOperationIds,
          workerContext,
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
          authorizeSubAgentTool: input.authorize(mcpNames),
          executeBuiltinTool: (tool, values, id, actor, gmailDraftSendApproved, gmailDraftSendStandingAuthorized,
            signal, expiresBy) =>
            input.builtin.execute(tool, values, actor, id, {
                gmailDraftSendApproved, gmailDraftSendStandingAuthorized, signal, expiresBy,
              }),
          builtinNames: new Set(definitions.map((definition) => definition.id)),
        })
      input.invocationSink.push(...result.invocations)
      return { inputSummary: result.inputSummary, output: result.output, success: result.success,
        ...(result.workerEvidence ? { workerEvidence: result.workerEvidence } : {}) }
    } catch (error) {
      // A later child admission can fail after earlier turns were already
      // metered. Keep those observed invocations in the parent run's spend;
      // the root reservations remain authoritative independently.
      input.invocationSink.push(...workerContext.invocationSink)
      if (!(error instanceof GoalBudgetError) || !['GOAL_CHILD_CAPACITY', 'GOAL_CAPACITY_HELD'].includes(error.code)) {
        throw error
      }
      return { inputSummary: summarizeToolInput(args), success: false,
        output: error.code === 'GOAL_CAPACITY_HELD'
          ? 'This helper could not start before another helper released its reserved capacity.'
          : 'The shared allowance has too little remaining capacity for this helper.' }
    }
  }
}
