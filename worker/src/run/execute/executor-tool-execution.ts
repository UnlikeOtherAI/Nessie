import type { BrowserImage } from '@unlikeotherai/kelpie-shared/browser-control'
import { IMPLEMENTED_EXECUTOR_OPERATION_KEYS, type AuthorizedActionContext } from '@nessie/schemas'

import { collectToolOriginalOutputs } from '../tool-original-output.js'
import { isCodingSessionToolName } from '../coding-session-tools.js'
import type { CodingSessionHooks } from '../executor-coding-sessions.js'
import { EXECUTOR_BROWSER_CONTROL_TOOL_NAME } from '../executor-browser-control.js'
import { commonBrowserRequest, commonBrowserWrites } from '../browser-control-actions.js'
import { presentBrowserImage } from '../browser-images.js'
import { reserveRunToolImageAttachment } from '../tool-image-attachments.js'
import { untrustedBrowserData } from '../browser-cloud/browser-tool-access.js'
import { executorToolName, type ExecutorToolset } from '../executor-toolset.js'
import {
  COMPUTER_WAIT_TOOL_NAME, EXECUTOR_COMMAND_ANSWER_WITHIN_MS, executorWaitLine,
} from '../executor-command-wait.js'
import {
  presentExecutorResultForModel,
} from '../executor-result-presentation.js'
import { resolveExecutorResultImages } from '../executor-result-images.js'
import type { AgenticToolResult } from '../tools.js'
import { emitWorkerAuditEvent } from './policy.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** A handle Nessie answered with (`executorCommandHandleResult`), or null for the program's own answer. */
const executorHandleOf = (result: AgenticToolResult): { program: string | null; status: string } | null => {
  if (!result.success || !result.output.startsWith('{"handle":')) return null
  try {
    const parsed = JSON.parse(result.output) as { program?: unknown; status?: unknown }
    return { program: typeof parsed.program === 'string' ? parsed.program : null, status: String(parsed.status) }
  } catch {
    return null
  }
}

const operationKeyOf = (toolName: string): string | undefined =>
  IMPLEMENTED_EXECUTOR_OPERATION_KEYS.find((operationKey) => executorToolName(operationKey) === toolName)

/**
 * An authorized executor tool call, as the main agent loop runs it: dispatched
 * audited when it acts, and shaped for the model last — with the
 * images a local program returned resolved to their attachments on the way.
 * The shaping is the only difference from `dispatch`, which stays the raw
 * document for every other caller. A coding-session tool is shaped by its own
 * module and gets the loop's hooks: the drain signal, and the thought-process
 * line a wait keeps current.
 */
export const createExecutorToolExecution = (
  deps: ExecutionDependencies,
  context: RunContext,
  toolset: ExecutorToolset,
  hooks: CodingSessionHooks = {},
) => async (
  toolName: string,
  args: Record<string, unknown>,
  toolCallId: string,
  toolActorContext: AuthorizedActionContext,
  signal?: AbortSignal, expiresBy?: Date,
): Promise<AgenticToolResult> => collectToolOriginalOutputs(async () => {
  signal?.throwIfAborted()
  if (toolset.codingSessions && isCodingSessionToolName(toolName)) {
    const callSignal = signal && hooks.signal ? AbortSignal.any([signal, hooks.signal]) : signal ?? hooks.signal
    return toolset.codingSessions.execute(toolName, args, toolCallId, { ...hooks, signal: callSignal })
  }
  if (toolName === COMPUTER_WAIT_TOOL_NAME && toolset.handledNames.has(toolName)) {
    return toolset.dispatch(toolName, args, toolCallId, { signal, expiresBy, onProgress: hooks.onProgress })
  }
  // The agent loop's computer calls answer within a few seconds or with a handle.
  const result = await toolset.dispatch(toolName, args, toolCallId,
    { signal, expiresBy, answerWithinMs: EXECUTOR_COMMAND_ANSWER_WITHIN_MS })
  const handle = executorHandleOf(result)
  if (handle?.status === 'waiting_for_owner') {
    await hooks.onProgress?.(toolName, executorWaitLine([{ progress: 'waiting_for_owner', program: handle.program }]))
  }
  const common = toolName.endsWith(EXECUTOR_BROWSER_CONTROL_TOOL_NAME) ? commonBrowserRequest(args) : null
  const browserAction = toolName === executorToolName('browser.act') || common && commonBrowserWrites(args)
  if (browserAction || toolName === executorToolName('command.run')) {
    const metadata = browserAction
      ? {
          action: common?.method ?? (typeof args.action === 'string' ? args.action : 'unknown'),
          ...(typeof args.nodeId === 'number' ? { nodeId: args.nodeId } : {}),
          runId: context.run.id,
          toolCallId,
        }
      : {
          program: typeof args.program === 'string' ? args.program : 'unknown',
          runId: context.run.id,
          toolCallId,
        }
    await emitWorkerAuditEvent(deps.prisma, toolActorContext, {
      action: browserAction
        ? 'executor.browser.action.dispatched'
        : 'executor.command.run.dispatched',
      metadata,
      outcome: result.success ? 'success' : 'error',
      resourceId: result.toolCallRecordId,
      resourceType: 'executor_command',
    })
  }
  // A handle is Nessie's own words, never framed as what the program said.
  if (handle) return result
  if (result.success && common?.method === 'tab.screenshot') {
    if (!toolCallId) throw new Error('A browser screenshot needs a durable tool invocation.')
    const response = JSON.parse(result.output) as { value: BrowserImage }
    const presented = await presentBrowserImage(deps.prisma, toolActorContext, response.value, {
      admit: reserveRunToolImageAttachment({
        organizationId: toolActorContext.tenant.organizationId,
        runId: context.run.id,
        toolCallId,
      }),
    })
    return { ...result, ...presented, output: untrustedBrowserData(presented.output) }
  }
  if (common) return { ...result, output: untrustedBrowserData(result.output) }
  const operationKey = operationKeyOf(toolName)
  // The images a local program returned, as the attachments that hold them.
  const images = operationKey === 'mcp.call'
    ? await resolveExecutorResultImages(deps.prisma, context.run.id, result)
    : undefined
  return presentExecutorResultForModel(operationKey, args, result, images)
})
