import type { McpToolResult } from '@nessie/mcp-client'
import { withInstanceMcpConnection } from '@nessie/mcp-manage'
import type { McpTransportConfig } from '@nessie/schemas'

import {
  deepCrmRequestId,
  recordDeepCrmSources,
  type DeepCrmCallContext,
  type DeepCrmSigner,
  type DeepCrmToolResult,
} from './deepcrm-call.js'
import {
  deepCrmIdentityRefusedSentence,
  deepCrmToolCallIdRequiredSentence,
  deepCrmUnreachableSentence,
} from './deepcrm-refusal-copy.js'
import {
  classifyDeepCrmCallFailure,
  DEEP_CRM_CALL_TIMEOUT_MS,
  deepCrmCallTransport,
  readDeepCrmAnswer,
} from './deepcrm-transport.js'
import { recordMcpConnectorUsage } from './mcp-usage.js'
import { DEEP_CRM_TASK_TOOL_NAMES } from './mcp-tool-names.js'
import { summarizeToolInput } from './tool-util.js'
import { recheckOriginalDeepCrmCall } from './deepcrm-original-call.js'
import type { OriginalMcpExecution } from '@nessie/runtime'

/**
 * The three DeepCRM tools Nessie itself declares
 * (docs/plans/2026-09-28-deepcrm-agent-tools/identity-and-forwarding.md →
 * "Long-running work"). A bulk upsert, a duplicate scan and an export answer
 * with an SDK Task; its follow-ups are JSON-RPC methods, not tools, so
 * `tools/list` cannot carry them and an agent could never finish what it
 * started. Each forwarder is a thin call to one method over the same signed
 * transport, present whenever the run holds any DeepCRM tool and granting
 * nothing: DeepCRM answers `NOT_FOUND` for a Task the tenant does not own.
 */

export type DeepCrmTaskMethod = 'get' | 'result' | 'cancel'

export type DeepCrmTaskToolDefinition = {
  name: (typeof DEEP_CRM_TASK_TOOL_NAMES)[number]
  method: DeepCrmTaskMethod
  /** What a person reads the call as, as DeepCRM's own tools carry a `Tool.title`. */
  title: string
  description: string
}

export const DEEP_CRM_TASK_TOOLS: readonly DeepCrmTaskToolDefinition[] = [
  {
    name: 'crm_task_get',
    method: 'get',
    title: 'Check task',
    description: 'Read the state of a DeepCRM Task — a bulk upsert, duplicate scan or export started earlier: '
      + 'working, completed, failed or cancelled, with its poll interval.',
  },
  {
    name: 'crm_task_result',
    method: 'result',
    title: 'Read task result',
    description: 'Read a completed DeepCRM Task\'s result: the answer of the tool that started it.',
  },
  {
    name: 'crm_task_cancel',
    method: 'cancel',
    title: 'Cancel task',
    description: 'Ask DeepCRM to stop a running Task.',
  },
]

export const DEEP_CRM_TASK_TOOL_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    taskId: { type: 'string', minLength: 1, description: 'The taskId DeepCRM returned when the work started.' },
  },
  required: ['taskId'],
  additionalProperties: false,
}

/** The one network seam of a Task follow-up. */
export type DeepCrmTaskCaller = (input: {
  transport: McpTransportConfig
  method: DeepCrmTaskMethod
  taskId: string
  timeoutMs: number
  originalExecution: OriginalMcpExecution
  revalidate: () => Promise<void>
}) => Promise<unknown>

export const callDeepCrmTask: DeepCrmTaskCaller = (input) =>
  withInstanceMcpConnection<unknown>({ transport: input.transport, originalExecution: input.originalExecution,
    revalidate: input.revalidate }, (manager, id) => {
    const options = { timeoutMs: input.timeoutMs }
    if (input.method === 'get') return manager.getTask(id, input.taskId, options)
    if (input.method === 'result') return manager.getTaskResult(id, input.taskId, options)
    return manager.cancelTask(id, input.taskId, options)
  })

/** A JSON-RPC error DeepCRM answered with (`NOT_FOUND`, `VALIDATION_FAILED`), not a failure to answer. */
const serverAnswer = (error: unknown): Record<string, unknown> | null => {
  const cause = error instanceof Error ? (error as Error & { cause?: unknown }).cause : undefined
  if (!cause || typeof cause !== 'object' || typeof (cause as { code?: unknown }).code !== 'number') return null
  const data = (cause as { data?: unknown }).data
  const detail = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {}
  return { ...detail, message: cause instanceof Error ? cause.message : String(cause) }
}

export const dispatchDeepCrmTaskTool = async (
  ctx: DeepCrmCallContext,
  input: {
    method: DeepCrmTaskMethod
    args: Record<string, unknown>
    toolCallId: string | undefined
    signer: DeepCrmSigner
    person: { userId: string; name: string }
    callTask?: DeepCrmTaskCaller
  },
): Promise<DeepCrmToolResult> => {
  const revalidate = () => recheckOriginalDeepCrmCall(ctx.originalCall, input.signer)
  await revalidate()
  const inputSummary = summarizeToolInput(input.args)
  const answer = (output: string, success = false): DeepCrmToolResult => ({ inputSummary, output, success })
  const taskId = typeof input.args.taskId === 'string' ? input.args.taskId.trim() : ''
  if (!taskId) {
    return { ...answer('taskId is required: the id DeepCRM returned when the work started.'), correctable: true }
  }
  if (!input.toolCallId?.trim()) return answer(deepCrmToolCallIdRequiredSentence())

  let transport: McpTransportConfig
  try {
    const headers = await ctx.identity.listCallHeaders({
        actor: 'agent',
        provenance: { agentId: ctx.agentId, runId: ctx.run.runId, toolCallId: input.toolCallId },
        identity: input.signer,
        team: { externalOrgId: ctx.team.externalOrgId, externalTeamId: ctx.team.externalTeamId },
        audience: ctx.mcpUrl,
        requestId: deepCrmRequestId(ctx.actorContext, input.toolCallId),
      })
    await revalidate()
    transport = deepCrmCallTransport({ identity: ctx.identity, mcpUrl: ctx.mcpUrl, headers })
  } catch (error) {
    await revalidate()
    const failure = classifyDeepCrmCallFailure(error)
    return answer(failure.kind === 'identity'
      ? deepCrmIdentityRefusedSentence(input.person.name, ctx.team.teamName)
      : deepCrmUnreachableSentence(failure.reason))
  }

  const operation = `tasks/${input.method}`
  const startedAt = Date.now()
  const usage = async (success: boolean) => {
    await revalidate()
    await recordMcpConnectorUsage(ctx.prisma, ctx.attribution, { connectorId: ctx.team.instanceId,
      latencyMs: Date.now() - startedAt, operation, success })
    await revalidate()
  }
  let raw: unknown
  try {
    await revalidate()
    raw = await (input.callTask ?? callDeepCrmTask)({
      transport, method: input.method, taskId, timeoutMs: DEEP_CRM_CALL_TIMEOUT_MS,
      originalExecution: ctx.originalExecution, revalidate,
    })
    await revalidate()
  } catch (error) {
    await revalidate()
    await usage(false)
    const refused = serverAnswer(error)
    if (refused) {
      await recordDeepCrmSources(ctx, null, input.person.userId)
      return answer(JSON.stringify(refused))
    }
    const failure = classifyDeepCrmCallFailure(error)
    return answer(failure.kind === 'identity'
      ? deepCrmIdentityRefusedSentence(input.person.name, ctx.team.teamName)
      : deepCrmUnreachableSentence(failure.reason))
  }

  if (input.method === 'result') {
    const result = readDeepCrmAnswer(raw as McpToolResult)
    const structured = result.kind === 'complete' || result.kind === 'error' ? result.structured : null
    await usage(result.kind === 'complete')
    await recordDeepCrmSources(ctx, structured, input.person.userId)
    return result.kind === 'complete' || result.kind === 'error'
      ? answer(result.output, result.kind === 'complete')
      : answer('The Task\'s result asks for input; read the Task again with mcp_crm_task_get.')
  }
  await usage(true)
  await recordDeepCrmSources(ctx, raw, input.person.userId)
  return answer(JSON.stringify(raw), true)
}
