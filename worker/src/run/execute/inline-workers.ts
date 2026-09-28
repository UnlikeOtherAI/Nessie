import {
  HISTORY_LOOKUP_TOOL_ID,
  type BuiltinToolDefinition,
  type InvocationRecord,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'
import { runDelegate, type DelegateExecuteContext } from '../delegate.js'
import { runHistoryLookup } from '../history-lookup.js'
import { INLINE_WORKER_DENIED_TOOL_IDS } from '../inline-worker-policy.js'
import type { McpToolset } from '../mcp-toolset.js'
import { DELEGATE_BUDGET, HISTORY_LOOKUP_BUDGET, type DelegateGate } from '../run-budget.js'
import { summarizeToolInput } from '../tool-util.js'
import type { AgenticToolResult } from '../tools.js'
import { BUILTIN_TOOL_SPEC_NAME, executeToolSpec } from '../builtin-toolset-deferred.js'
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
  descriptors: ToolSchemaDescriptor[]
  gate: DelegateGate
  inference: RunInference
  invocationSink: InvocationRecord[]
  mcpToolset: McpToolset
  wrapToolCall: NonNullable<DelegateExecuteContext['wrapToolCall']>
}) => {
  const definitions = input.definitions.filter((tool) => !INLINE_WORKER_DENIED_TOOL_IDS.has(tool.id))
  const descriptors = input.descriptors.filter((tool) => !INLINE_WORKER_DENIED_TOOL_IDS.has(tool.toolName))
  return async (
    name: string, args: Record<string, unknown>, signal?: AbortSignal,
  ): Promise<AgenticToolResult | null> => {
    if (name !== 'delegate' && name !== HISTORY_LOOKUP_TOOL_ID) return null
    signal?.throwIfAborted()
    if (!input.gate.tryAcquire()) return {
      inputSummary: summarizeToolInput(args), output: input.gate.overLimitMessage(name), success: false,
    }
    const view = input.mcpToolset.createView()
    const result = name === HISTORY_LOOKUP_TOOL_ID
      ? await runHistoryLookup(args, {
        signal,
        wrapToolCall: input.wrapToolCall,
        authorizeSubAgentTool: input.authorize(new Set()),
        channelId: typeof args['channelId'] === 'string' && args['channelId'].trim()
          ? args['channelId'].trim() : input.channelId,
        definitions: input.definitions,
        executeBuiltinTool: (tool, values, id, actor) => input.builtin.execute(tool, values, actor, id),
        runInference: input.inference.runUtility,
      })
      : await runDelegate(args, {
        signal,
        wrapToolCall: input.wrapToolCall,
        mcpView: view,
        mcpToolset: input.mcpToolset,
        runInference: input.inference.runUtility,
        authorizeSubAgentTool: input.authorize(view.handledNames),
        executeBuiltinTool: (tool, values, id, actor, gmailDraftSendApproved, gmailDraftSendStandingAuthorized) =>
          tool === BUILTIN_TOOL_SPEC_NAME
            ? Promise.resolve(executeToolSpec(values, definitions, [...descriptors, ...view.descriptors]))
            : input.builtin.execute(tool, values, actor, id, {
              gmailDraftSendApproved, gmailDraftSendStandingAuthorized,
            }),
        builtinDescriptors: descriptors,
      })
    input.invocationSink.push(...result.invocations)
    return { inputSummary: result.inputSummary, output: result.output, success: result.success }
  }
}
