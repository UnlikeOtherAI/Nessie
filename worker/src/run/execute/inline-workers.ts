import {
  HISTORY_LOOKUP_TOOL_ID,
  seedToolCatalog,
  type BuiltinToolDefinition,
  type InvocationRecord,
} from '@nessie/runtime'
import { runDelegate, type DelegateExecuteContext } from '../delegate.js'
import { runHistoryLookup } from '../history-lookup.js'
import { INLINE_WORKER_DENIED_TOOL_IDS } from '../inline-worker-policy.js'
import { createRunToolCatalog } from '../tool-catalog-adapter.js'
import type { McpToolset } from '../mcp-toolset.js'
import { DELEGATE_BUDGET, HISTORY_LOOKUP_BUDGET, type DelegateGate } from '../run-budget.js'
import { summarizeToolInput } from '../tool-util.js'
import type { AgenticToolResult } from '../tools.js'
import type { createBuiltinToolExecutor } from './builtin-runtime-context.js'
import type { RunInference } from './run-inference.js'

export const inlineWorkerTimeoutMs = (name: string): number | undefined => {
  if (name === 'delegate') return DELEGATE_BUDGET.maxWallclockMs + 5_000
  if (name === HISTORY_LOOKUP_TOOL_ID) return HISTORY_LOOKUP_BUDGET.maxWallclockMs + 5_000
  return undefined
}

/** Both disposable worker paths share the same admission, schema and deadline boundary. */
export const createInlineWorkerExecutor = (input: {
  authorize: (names: ReadonlySet<string>) => DelegateExecuteContext['authorizeSubAgentTool']
  builtin: ReturnType<typeof createBuiltinToolExecutor>
  channelId: string
  definitions: BuiltinToolDefinition[]
  gate: DelegateGate
  inference: RunInference
  invocationSink: InvocationRecord[]
  mcpToolset: McpToolset
  selectedOperationIds: ReadonlySet<string> | null
  /**
   * Tool preloading for the workers (docs/standards/run-preparation.md): a
   * `delegate` child inherits its parent's active set, intersected with its
   * own catalog, and `history_lookup`'s two operations are active from the
   * start. Off with the run's flag.
   */
  preload: { enabled: boolean; parentActiveIds: () => readonly string[] }
  recordMcpGuidePage?: DelegateExecuteContext['recordMcpGuidePage']
  recordMcpLoadedSources?: DelegateExecuteContext['recordMcpLoadedSources']
  onToolStep?: DelegateExecuteContext['onToolStep']
  wrapToolCall: NonNullable<DelegateExecuteContext['wrapToolCall']>
}) => {
  const definitions = input.definitions.filter((tool) => !INLINE_WORKER_DENIED_TOOL_IDS.has(tool.id))
  const mcpNames = new Set(input.mcpToolset.entries.map((entry) => entry.exposedName))
  const childCatalog = () => {
    const catalog = createRunToolCatalog({
      builtins: definitions,
      mcpToolset: input.mcpToolset,
      executorDescriptors: [],
      selectedOperationIds: input.selectedOperationIds,
    })
    // The parent's active set, as far as the child's own catalog holds it; an
    // id the child may not hold is an `unknown` drop, never an admission.
    if (input.preload.enabled) seedToolCatalog(catalog, [{ ids: input.preload.parentActiveIds(), source: 'parent' }])
    return catalog
  }
  return async (
    name: string, args: Record<string, unknown>, signal?: AbortSignal,
  ): Promise<AgenticToolResult | null> => {
    if (name !== 'delegate' && name !== HISTORY_LOOKUP_TOOL_ID) return null
    signal?.throwIfAborted()
    if (!input.gate.tryAcquire()) return {
      inputSummary: summarizeToolInput(args), output: input.gate.overLimitMessage(name), success: false,
    }
    const result = name === HISTORY_LOOKUP_TOOL_ID
      ? await runHistoryLookup(args, {
        signal,
        wrapToolCall: input.wrapToolCall,
        authorizeSubAgentTool: input.authorize(new Set()),
        channelId: typeof args['channelId'] === 'string' && args['channelId'].trim()
          ? args['channelId'].trim() : input.channelId,
        definitions: input.definitions,
        executeBuiltinTool: (tool, values, id, actor) => input.builtin.execute(tool, values, actor, id),
        preloadTools: input.preload.enabled,
        runInference: input.inference.runUtility,
      })
      : await runDelegate(args, {
        signal,
        wrapToolCall: input.wrapToolCall,
        catalog: childCatalog(),
        mcpToolset: input.mcpToolset,
        recordMcpGuidePage: input.recordMcpGuidePage,
        recordMcpLoadedSources: input.recordMcpLoadedSources,
        onToolStep: input.onToolStep,
        runInference: input.inference.runUtility,
        authorizeSubAgentTool: input.authorize(mcpNames),
        executeBuiltinTool: (tool, values, id, actor, gmailDraftSendApproved, gmailDraftSendStandingAuthorized) =>
          input.builtin.execute(tool, values, actor, id, {
              gmailDraftSendApproved, gmailDraftSendStandingAuthorized,
            }),
        builtinNames: new Set(definitions.map((definition) => definition.id)),
      })
    input.invocationSink.push(...result.invocations)
    return { inputSummary: result.inputSummary, output: result.output, success: result.success }
  }
}
