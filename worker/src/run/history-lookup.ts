import {
  HISTORY_LOOKUP_TOOL_ID,
  MESSAGE_HISTORY_TOOL_ID,
  TOOL_CATALOG_NAME,
  ToolCatalog,
  type BuiltinToolDefinition,
  type InvocationRecord,
  type ProviderMessage,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'

import { runAgenticLoop } from './agentic-loop.js'
import {
  AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION,
  SYSTEM_TOOL_FEEDBACK_INSTRUCTION,
  SYSTEM_TOOL_FEEDBACK_TOOL_ID,
} from '@nessie/schemas'
import { buildContextPlan } from './context-window.js'
import { builtinCatalogOperations } from './tool-catalog-adapter.js'
import type { DelegateExecuteContext, DelegateRunner } from './delegate.js'
import { HISTORY_LOOKUP_BUDGET } from './run-budget.js'
import { inlineWorkerSignal } from './inline-worker-policy.js'
import { summarizeToolInput } from './tool-util.js'
import type { AgenticToolResult } from './tools.js'
import type { ToolActorContext, ToolAuthorizationDecision } from './execute/tool-authorization.js'
import { AGENT_SECRET_SAFETY_INSTRUCTION } from './execute/prompt.js'
import {
  PRODUCT_AWARENESS_TOKEN_RESERVE, withProductAwareness, type ProductAgentIdentity,
} from './execute/product-awareness.js'
import { coverProviderInputComponent } from './execute/provenanced-provider-input.js'

/** History reads plus the intrinsic, procedure-only feedback sink; no other capabilities. */
export const HISTORY_LOOKUP_TOOL_IDS = [MESSAGE_HISTORY_TOOL_ID, 'message_search', SYSTEM_TOOL_FEEDBACK_TOOL_ID] as const

const HISTORY_LOOKUP_SYSTEM_PROMPT = `You are a focused sub-agent. Another agent sent you to read one conversation's history and answer one question about it.

Rules:
- ${SYSTEM_TOOL_FEEDBACK_INSTRUCTION}
- ${AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION}
- Read with message_history. Pass the returned nextBefore as before to go further back, until you can answer or the history ends.
- Use message_search only to check whether one specific phrase was said.
- Answer only from what the messages say. Quote exact wording when the question is about what was said.
- Keep the answer short. Link each message you rely on, using its link value.
- If the history does not contain the answer, say so plainly.
- Do not ask questions. Stop when you have the answer.
- ${AGENT_SECRET_SAFETY_INSTRUCTION}`

export type HistoryLookupContext = {
  agent?: ProductAgentIdentity
  conversation?: DelegateExecuteContext['conversation']
  workerContext?: DelegateExecuteContext['workerContext']
  /** The run's own model, which every inline worker runs on. */
  model?: string | null
  contextWindowTokens?: number | null
  outputReserveTokens?: number | null
  signal?: AbortSignal
  wrapToolCall?: DelegateExecuteContext['wrapToolCall']
  /** The same pre-dispatch gate the main loop runs, for the nested tool name. */
  authorizeSubAgentTool: (
    toolName: string,
    args: Record<string, unknown>,
  ) => Promise<ToolAuthorizationDecision>
  /** The conversation this lookup is bound to. */
  channelId: string
  /** The read tools this run resolved; a tool the run may not call is never offered. */
  definitions: readonly BuiltinToolDefinition[]
  executeBuiltinTool: (
    toolName: string,
    args: Record<string, unknown>,
    toolCallId: string,
    toolActorContext: ToolActorContext,
    signal?: AbortSignal, expiresBy?: Date,
  ) => Promise<AgenticToolResult>
  runInference: DelegateRunner
}

export type HistoryLookupResult = AgenticToolResult & { invocations: InvocationRecord[] }

/**
 * The schema the sub-agent sees has no `channelId`: the lookup is bound to one
 * conversation, and the runner sets it on every call. A search that left the
 * channel out once read its owner's private conversation and stamped a public
 * post with it; here the argument is not the model's to leave out.
 */
const boundDescriptor = (definition: BuiltinToolDefinition): ToolSchemaDescriptor => {
  const parameters = definition.parameters as {
    properties?: Record<string, unknown>
    required?: string[]
  }
  const properties = Object.fromEntries(
    Object.entries(parameters.properties ?? {}).filter(([name]) => name !== 'channelId'),
  )
  return {
    toolName: definition.id,
    description: definition.description,
    inputSchema: {
      ...parameters,
      properties,
      required: (parameters.required ?? []).filter((name) => name !== 'channelId'),
    },
  }
}

const failure = (inputSummary: string, output: string): HistoryLookupResult => ({
  inputSummary,
  invocations: [],
  output,
  success: false,
})

export const runHistoryLookup = async (
  args: Record<string, unknown>,
  ctx: HistoryLookupContext,
): Promise<HistoryLookupResult> => {
  const question = typeof args['question'] === 'string' ? args['question'] : ''
  const inputSummary = summarizeToolInput({ question: question.slice(0, 160) })
  if (!question.trim() || question.length > 8_000) {
    return failure(inputSummary, `${HISTORY_LOOKUP_TOOL_ID} failed: "question" is required.`)
  }

  const allowed = new Set<string>(HISTORY_LOOKUP_TOOL_IDS)
  const definitions = ctx.definitions.filter((definition) => allowed.has(definition.id))
  if (!definitions.some((tool) => tool.id === MESSAGE_HISTORY_TOOL_ID)) {
    return failure(
      inputSummary,
      `${HISTORY_LOOKUP_TOOL_ID} failed: this agent may not read message history.`,
    )
  }
  const catalog = new ToolCatalog(builtinCatalogOperations(definitions).map((operation) => ({
    ...operation, descriptor: boundDescriptor(definitions.find(
      (definition) => definition.id === operation.descriptor.toolName,
    )!),
  })))
  catalog.execute({ action: 'load', operationIds: ['system_tool_feedback'] })
  if (ctx.workerContext) {
    const descriptor = ctx.workerContext.toolDescriptor
    catalog.addOperations([{ capabilityId: 'working-context', capabilityLabel: 'Working context',
      capabilityBrief: 'Inspect and maintain this isolated history lookup context.', descriptor,
      summary: descriptor.description }])
    catalog.execute({ action: 'load', operationIds: [descriptor.toolName] })
  }

  const initialMessages: ProviderMessage[] = [
    coverProviderInputComponent(
      { role: 'system', content: HISTORY_LOOKUP_SYSTEM_PROMPT },
      'prompt_system',
    ),
    coverProviderInputComponent(
      { role: 'user', content: `Question:\n${question}` },
      'loop_instruction',
    ),
  ]

  const signal = inlineWorkerSignal(HISTORY_LOOKUP_BUDGET.maxWallclockMs, ctx.signal)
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
        const { output, success } = catalog.execute(toolArgs)
        return { output, success, inputSummary: summarizeToolInput(toolArgs) }
      }
      if (!catalog.isActive(toolName)) {
        return {
          inputSummary: summarizeToolInput(toolArgs),
          output: `Sub-agent attempted to call a tool not in its toolset: ${toolName}`,
          success: false,
        }
      }
      const boundArgs = toolName === SYSTEM_TOOL_FEEDBACK_TOOL_ID ? toolArgs : { ...toolArgs, channelId: ctx.channelId }
      const authorization = await ctx.authorizeSubAgentTool(toolName, boundArgs)
      if (authorization.decision !== 'allow') {
        return authorization.decision === 'deny'
          ? authorization.result
          : {
            inputSummary: summarizeToolInput(boundArgs),
            output: 'This nested tool call requires approval from the main run.',
            success: false,
          }
      }
      const dispatch = () => ctx.executeBuiltinTool(toolName, authorization.executionArgs, toolCallId,
        authorization.toolActorContext, effectSignal, expiresBy)
      return dispatch()
  }

  const loopResult = await runAgenticLoop({
    budget: HISTORY_LOOKUP_BUDGET,
    ...(ctx.workerContext ? { contextController: ctx.workerContext.controller,
      invocationSink: ctx.workerContext.invocationSink,
      ...(ctx.workerContext.resume ? { resume: ctx.workerContext.resume } : {}) } : {}),
    checkCancelled: async () => signal.aborted,
    callbacks: {
      onIterationStart: async () => undefined,
      onToolCallStart: async () => undefined,
      onToolCallEnd: async () => undefined,
      onTextDelta: async () => undefined,
      onBudgetExhausted: async () => undefined,
      ...(ctx.workerContext ? { onCheckpoint: ctx.workerContext.onCheckpoint } : {}),
    },
    executeTool: async (toolName, toolArgs, toolCallId) => {
      const dispatch = (boundedSignal?: AbortSignal, expiresBy?: Date) =>
        executeWorkerTool(toolName, toolArgs, toolCallId, boundedSignal, expiresBy)
      // History lookup dispatches only Nessie's own builtins.
      const result = ctx.wrapToolCall
        ? await ctx.wrapToolCall(toolName, toolArgs, dispatch, undefined, false) : await dispatch()
      return await ctx.workerContext?.retainResult(toolCallId, result) ?? result
    },
    initialMessages,
    getToolSnapshot: () => catalog.snapshot(),
    contextPlanForTools: (schemaTokens) => buildContextPlan({ model: ctx.model,
      reservedInstructionTokens: PRODUCT_AWARENESS_TOKEN_RESERVE,
      contextWindowTokens: ctx.contextWindowTokens,
      outputReserveTokens: ctx.outputReserveTokens,
      toolSchemaTokens: schemaTokens }),
    runInference: async (messages, captured, _options, snapshot) => {
      signal.throwIfAborted()
      const informed = withProductAwareness(messages, { agent: ctx.agent, conversation: ctx.conversation, catalog })
      return ctx.runInference(
        await ctx.workerContext?.admitProviderContext(informed) ?? informed,
        snapshot?.descriptors ?? catalog.snapshot().descriptors,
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
    tools: catalog.snapshot().descriptors,
  })

  const finalText = loopResult.finalText.trim()
  const evidence = await ctx.workerContext?.evidenceReceipt?.()
  const receipt = evidence ? `${JSON.stringify({ workerEvidence: evidence })}\n` : ''
  return {
    inputSummary,
    invocations: loopResult.invocations,
    ...(evidence ? { workerEvidence: evidence } : {}),
    output: receipt + (finalText.length > 0
      ? finalText
      : `${HISTORY_LOOKUP_TOOL_ID} exhausted its budget (${loopResult.exhaustedBudget ?? 'unknown'}) `
        + 'without an answer. Read the history yourself with message_history.'),
    success: !loopResult.cancelled && !loopResult.exhaustedBudget && finalText.length > 0,
  }
}
